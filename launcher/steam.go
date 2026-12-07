package main

import (
	"errors"
	"fmt"
	"hash/crc32"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

// "Add to Steam": Nepal Racing as a non-Steam game in the player's Steam library, with the release's art, when they
// ask for it (Settings in the game, appapi.go). It is what Steam ROM Manager, BoilR and Heroic do:
//
//   - Steam is found where it installs itself: on Windows where the registry says (HKCU\Software\Valve\Steam,
//     SteamPath), else Program Files (x86); on macOS in ~/Library/Application Support/Steam; on Linux (the Steam Deck
//     too) in ~/.steam/steam, ~/.local/share/Steam, or the Flatpak's or the Snap's folder. Its accounts are the
//     numeric folders in userdata/ (0 is no account), and every one gets the game, as BoilR and Steam ROM Manager do
//     by default: a shortcut shows only to the account it is written for, and the launcher can't tell which of the
//     computer's players asked.
//   - Each account's config/shortcuts.vdf (binary VDF, steamvdf.go) is read, the game's entry added or brought up
//     to date (one that runs this launcher, or one named Nepal Racing: never a second one), and written whole, every
//     other entry and field as it was, after a copy of the old file is kept beside it
//     (shortcuts.vdf.librecorsa-backup).
//   - A new entry's id is crc32(Exe + AppName) | 0x80000000, Exe as written (quoted), as Steam and those tools make
//     it. An entry already there keeps its id: Steam keeps the play time, collections and pictures by it.
//   - The art goes in config/grid/, named by that id: <id>p.jpg (the cover), <id>.jpg (the wide cover),
//     <id>_hero.jpg (the background), <id>_logo.png, and <id>.json, where the logo sits, when there is none (Steam
//     shows no logo for a shortcut without one). The entry's icon is the art folder's icon.
//   - Steam keeps shortcuts.vdf in memory and writes it when it quits, over any change: so nothing is written while
//     Steam runs, and the player is asked to quit it first. Steam is never closed for them.

// steamAppName is the entry's name in the library
const steamAppName = "Nepal Racing"

// steamDirEnv names a Steam folder to use instead of finding one: for tests, which must never touch a real Steam
const steamDirEnv = "LIBRECORSA_STEAM_DIR"

// steamBackupSuffix names the copy of shortcuts.vdf kept before it is written
const steamBackupSuffix = ".librecorsa-backup"

// steamGridArt are the art folder's pictures and the names Steam's grid folder takes them by, after the id
var steamGridArt = []struct{ file, slot, ext string }{
	{"librecorsa-cover-600x900.jpg", "p", ".jpg"},
	{"librecorsa-header-920x430.jpg", "", ".jpg"},
	{"librecorsa-hero-3840x1240.jpg", "_hero", ".jpg"},
	{"librecorsa-logo-1280.png", "_logo", ".png"},
}

// steamImageExts are the picture files Steam reads for a slot: another one in a slot the art goes in would be shown
// instead of it, so it goes
var steamImageExts = []string{".png", ".jpg", ".jpeg", ".webp", ".tga"}

// steamLogoPosition is Steam's own default for where a library logo sits, as Steam ROM Manager writes it
const steamLogoPosition = "{\n\t\"nVersion\": 1,\n\t\"logoPosition\": {\n\t\t\"pinnedPosition\": \"BottomLeft\",\n\t\t\"nWidthPct\": 50,\n\t\t\"nHeightPct\": 50,\n\t\t\"nVersion\": 1\n\t}\n}\n"

// Why a launcher can't add itself (steamStatus.Reason)
const (
	steamReasonDev          = "dev"          // run in a clone or by go run: its program is a temporary one
	steamReasonTranslocated = "translocated" // macOS: run from where it was downloaded, from a copy that goes
	steamReasonUnknownExe   = "unknown"      // the launcher's own path is unknown
)

// steam adds this launcher to Steam
type steam struct {
	goos   string
	home   string
	getenv func(string) string
	// registryPath is Steam's folder as the Windows registry has it ("" elsewhere, or when it doesn't say)
	registryPath func() string
	// running reports whether Steam runs
	running func() (bool, error)
	// exe is the launcher's program, links followed; artDir the release's art
	exe    string
	artDir string
	// reason is why it can't add itself ("" when it can)
	reason string
}

// newSteam is the Steam of this system, for the launcher at exe (clone: run in a clone)
func newSteam(goos, exe, artDir string, clone bool) *steam {
	home, _ := os.UserHomeDir()
	s := &steam{goos: goos, home: home, getenv: os.Getenv, registryPath: steamRegistryPath, running: steamRunning, exe: exe, artDir: artDir}
	switch {
	case clone:
		s.reason = steamReasonDev
	case exe == "":
		s.reason = steamReasonUnknownExe
	case goos == "darwin" && strings.Contains(filepath.ToSlash(exe), "/AppTranslocation/"):
		s.reason = steamReasonTranslocated
	}
	return s
}

// roots are the folders Steam may be in, most likely first
func (s *steam) roots() []string {
	if dir := s.getenv(steamDirEnv); dir != "" {
		return []string{dir}
	}
	var roots []string
	switch s.goos {
	case "windows":
		if p := s.registryPath(); p != "" {
			roots = append(roots, p)
		}
		for _, pf := range []string{s.getenv("ProgramFiles(x86)"), `C:\Program Files (x86)`} {
			if pf != "" {
				roots = append(roots, pf+`\Steam`)
			}
		}
	case "darwin":
		if s.home != "" {
			roots = append(roots, filepath.Join(s.home, "Library", "Application Support", "Steam"))
		}
	default:
		if s.home != "" {
			flatpak := filepath.Join(s.home, ".var", "app", "com.valvesoftware.Steam")
			roots = append(roots,
				filepath.Join(s.home, ".steam", "steam"),
				filepath.Join(s.home, ".local", "share", "Steam"),
				filepath.Join(flatpak, ".steam", "steam"),
				filepath.Join(flatpak, ".local", "share", "Steam"),
				filepath.Join(s.home, "snap", "steam", "common", ".local", "share", "Steam"),
			)
		}
	}
	return roots
}

// findRoot is the first folder holding Steam's userdata/ ("" when there is none)
func (s *steam) findRoot() string {
	for _, r := range s.roots() {
		if isDir(filepath.Join(r, "userdata")) {
			return r
		}
	}
	return ""
}

// steamAccounts are the account folders in userdata/: numeric names, not 0, in order
func steamAccounts(root string) []string {
	entries, err := os.ReadDir(filepath.Join(root, "userdata"))
	if err != nil {
		return nil
	}
	var ids []string
	for _, e := range entries {
		n, err := strconv.ParseUint(e.Name(), 10, 32)
		if err != nil || n == 0 || strconv.FormatUint(n, 10) != e.Name() || !isDir(filepath.Join(root, "userdata", e.Name())) {
			continue
		}
		ids = append(ids, e.Name())
	}
	slices.SortFunc(ids, func(a, b string) int {
		x, _ := strconv.ParseUint(a, 10, 32)
		y, _ := strconv.ParseUint(b, 10, 32)
		return int(int64(x) - int64(y))
	})
	return ids
}

// isFlatpakSteam reports whether root is the Flatpak's Steam, links followed (~/.steam may lead there)
func isFlatpakSteam(root string) bool {
	if resolved, err := filepath.EvalSymlinks(root); err == nil {
		root = resolved
	}
	return strings.Contains(filepath.ToSlash(root)+"/", "/.var/app/com.valvesoftware.Steam/")
}

// steamTarget is what an entry for this launcher holds
type steamTarget struct {
	// Exe and StartDir as written (quoted)
	Exe, StartDir string
	// LaunchPrefix starts its launch options: the Flatpak's Steam runs a program of the host's through
	// flatpak-spawn (as BoilR does), the launcher's path being the first option
	LaunchPrefix string
	// Icon is the art folder's icon, when it is there
	Icon string
}

// target is the entry for this launcher in the Steam at root. On macOS the program inside the app, as Heroic adds
// one: Steam starts it and sees it run until the game's window closes.
func (s *steam) target(root string) steamTarget {
	sep := "/"
	if s.goos == "windows" {
		sep = `\`
	}
	dir := s.exe[:strings.LastIndex(s.exe, sep)+1]
	t := steamTarget{Exe: quote(s.exe), StartDir: quote(dir)}
	if s.goos == "linux" && isFlatpakSteam(root) {
		t.Exe = "flatpak-spawn"
		t.LaunchPrefix = "--host " + quote(s.exe)
	}
	icon := "librecorsa-icon-512.png"
	if s.goos == "windows" {
		icon = "librecorsa-icon.ico"
	}
	if p := filepath.Join(s.artDir, icon); s.artDir != "" && isFile(p) {
		t.Icon = p
	}
	return t
}

func quote(s string) string { return `"` + s + `"` }

// unquote takes the quotes off a path Steam wrote quoted
func unquote(s string) string {
	s = strings.TrimSpace(s)
	if len(s) >= 2 && s[0] == '"' && s[len(s)-1] == '"' {
		return s[1 : len(s)-1]
	}
	return s
}

// steamAppID is a new entry's id: crc32 of its Exe (as written) and name, with the top bit set
func steamAppID(exe, name string) uint32 {
	return crc32.ChecksumIEEE([]byte(exe+name)) | 0x80000000
}

// samePath compares paths as the system does: without regard to case on Windows
func (s *steam) samePath(a, b string) bool {
	if s.goos == "windows" {
		return strings.EqualFold(a, b)
	}
	return a == b
}

// runsLauncher reports whether an entry runs this launcher: its Exe, or the Flatpak's first launch option
func (s *steam) runsLauncher(entry []*vdfNode) bool {
	exe := unquote(field(entry, "Exe").str())
	if s.samePath(exe, s.exe) {
		return true
	}
	if exe == "flatpak-spawn" {
		opts := field(entry, "LaunchOptions").str()
		if rest, ok := strings.CutPrefix(opts, "--host "); ok {
			return strings.HasPrefix(rest, quote(s.exe))
		}
	}
	return false
}

// findEntry is the shortcuts map's entry for Nepal Racing: one that runs this launcher, else one named Nepal Racing (an
// older copy's, or one added by hand)
func (s *steam) findEntry(shortcuts *vdfNode) (entry *vdfNode, current bool) {
	var named *vdfNode
	for _, n := range shortcuts.Fields {
		if n.Type != vdfMap {
			continue
		}
		if s.runsLauncher(n.Fields) {
			return n, true
		}
		if named == nil && strings.EqualFold(strings.TrimSpace(field(n.Fields, "AppName").str()), steamAppName) {
			named = n
		}
	}
	return named, false
}

// shortcutsFile is an account's shortcuts.vdf
func shortcutsFile(root, account string) string {
	return filepath.Join(root, "userdata", account, "config", "shortcuts.vdf")
}

// readShortcuts reads an account's shortcuts.vdf and its "shortcuts" map; a file not there yet is an empty one
func readShortcuts(file string) (f *vdfFile, shortcuts *vdfNode, existed bool, err error) {
	b, err := os.ReadFile(file)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		shortcuts = &vdfNode{Type: vdfMap, Key: []byte("shortcuts"), End: vdfEnd}
		return &vdfFile{Fields: []*vdfNode{shortcuts}, End: vdfEnd, HasEnd: true}, shortcuts, false, nil
	case err != nil:
		return nil, nil, false, err
	}
	if f, err = parseVDF(b); err != nil {
		return nil, nil, true, err
	}
	shortcuts = field(f.Fields, "shortcuts")
	if shortcuts == nil || shortcuts.Type != vdfMap {
		if len(f.Fields) != 0 {
			return nil, nil, true, fmt.Errorf("%w: no shortcuts list in it", errVDF)
		}
		// An empty file: the list goes in
		shortcuts = &vdfNode{Type: vdfMap, Key: []byte("shortcuts"), End: vdfEnd}
		f.Fields = append(f.Fields, shortcuts)
		if !f.HasEnd {
			f.End, f.HasEnd = vdfEnd, true
		}
	}
	return f, shortcuts, true, nil
}

// steamStatus is what GET /__launcher/steam answers
type steamStatus struct {
	// Available: this launcher can add itself; Reason says why not ("dev", "translocated")
	Available bool   `json:"available"`
	Reason    string `json:"reason,omitempty"`
	// Found: Steam is installed, with Accounts accounts
	Found    bool `json:"found"`
	Accounts int  `json:"accounts"`
	// Added: accounts whose entry runs this launcher; Other: accounts whose Nepal Racing entry runs another copy
	Added int `json:"added"`
	Other int `json:"other"`
	// Running: Steam runs, so nothing can be written until it quits
	Running bool `json:"running"`
	// Problem: an account's shortcuts.vdf can't be read (it isn't changed)
	Problem string `json:"problem,omitempty"`
}

// status reads where Steam and the game's entries are; it writes nothing
func (s *steam) status() steamStatus {
	st := steamStatus{Available: s.reason == "", Reason: s.reason}
	root := s.findRoot()
	if root == "" {
		return st
	}
	accounts := steamAccounts(root)
	st.Found = len(accounts) > 0
	st.Accounts = len(accounts)
	for _, a := range accounts {
		_, shortcuts, _, err := readShortcuts(shortcutsFile(root, a))
		if err != nil {
			st.Problem = err.Error()
			continue
		}
		if entry, current := s.findEntry(shortcuts); current {
			st.Added++
		} else if entry != nil {
			st.Other++
		}
	}
	if running, err := s.running(); err == nil {
		st.Running = running
	}
	return st
}

// Why adding to Steam failed (the API's codes)
var (
	errSteamRunning     = errors.New("Steam is running: quit Steam (Steam > Exit), then try again")
	errSteamNotFound    = errors.New("Steam isn't installed for this user, or has no account yet")
	errSteamUnavailable = errors.New("this Nepal Racing can't add itself to Steam")
)

// steamResult is what an add did
type steamResult struct {
	// Result is "added" when an account got a new entry, else "updated"
	Result   string `json:"result"`
	Accounts int    `json:"accounts"`
}

// add puts Nepal Racing in every account's library, or brings its entry and art up to date
func (s *steam) add() (*steamResult, error) {
	if s.reason != "" {
		return nil, fmt.Errorf("%w (%s)", errSteamUnavailable, s.reason)
	}
	root := s.findRoot()
	accounts := steamAccounts(root)
	if root == "" || len(accounts) == 0 {
		return nil, errSteamNotFound
	}
	running, err := s.running()
	if err != nil {
		return nil, fmt.Errorf("couldn't tell whether Steam is running: %w", err)
	}
	if running {
		return nil, errSteamRunning
	}
	res := &steamResult{Result: "updated"}
	var errs []error
	for _, a := range accounts {
		added, err := s.addTo(root, a)
		if err != nil {
			errs = append(errs, fmt.Errorf("account %s: %w", a, err))
			continue
		}
		res.Accounts++
		if added {
			res.Result = "added"
		}
	}
	if len(errs) != 0 {
		return res, errors.Join(errs...)
	}
	return res, nil
}

// addTo adds the entry to one account, or updates it; it reports whether it was new
func (s *steam) addTo(root, account string) (bool, error) {
	file := shortcutsFile(root, account)
	f, shortcuts, existed, err := readShortcuts(file)
	if err != nil {
		return false, fmt.Errorf("can't read its shortcuts.vdf, so it is left as it is: %w", err)
	}
	t := s.target(root)
	entry, _ := s.findEntry(shortcuts)
	added := entry == nil
	if added {
		entry = &vdfNode{Type: vdfMap, Key: []byte(nextShortcutKey(shortcuts)), End: vdfEnd, Fields: newShortcutFields(t)}
		shortcuts.Fields = append(shortcuts.Fields, entry)
	} else {
		s.updateEntry(entry, t)
	}
	id, ok := field(entry.Fields, "appid").u32()
	if !ok || id == 0 {
		id = steamAppID(field(entry.Fields, "Exe").str(), field(entry.Fields, "AppName").str())
		entry.Fields = setInt32(entry.Fields, "appid", id)
	}
	// The pictures first: an entry without them is worse than pictures without an entry
	if err := s.writeArt(filepath.Join(root, "userdata", account, "config", "grid"), id); err != nil {
		return false, fmt.Errorf("couldn't put the art in Steam: %w", err)
	}
	if existed {
		if err := copyFileAtomic(file, file+steamBackupSuffix); err != nil {
			return false, fmt.Errorf("couldn't keep a copy of shortcuts.vdf, so it is left as it is: %w", err)
		}
	}
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		return false, err
	}
	if err := writeFileAtomic(file, f.bytes()); err != nil {
		return false, err
	}
	return added, nil
}

// nextShortcutKey is the key a new entry takes: one past the highest number among the entries ("0" for the first)
func nextShortcutKey(shortcuts *vdfNode) string {
	next := 0
	for _, n := range shortcuts.Fields {
		if i, err := strconv.Atoi(string(n.Key)); err == nil && i >= next {
			next = i + 1
		}
	}
	return strconv.Itoa(next)
}

// newShortcutFields is a new entry, with the fields Steam writes for one, in its order
func newShortcutFields(t steamTarget) []*vdfNode {
	return []*vdfNode{
		int32Field("appid", steamAppID(t.Exe, steamAppName)),
		stringField("AppName", steamAppName),
		stringField("Exe", t.Exe),
		stringField("StartDir", t.StartDir),
		stringField("icon", t.Icon),
		stringField("ShortcutPath", ""),
		stringField("LaunchOptions", t.LaunchPrefix),
		int32Field("IsHidden", 0),
		int32Field("AllowDesktopConfig", 1),
		int32Field("AllowOverlay", 1),
		int32Field("OpenVR", 0),
		int32Field("Devkit", 0),
		stringField("DevkitGameID", ""),
		int32Field("DevkitOverrideAppID", 0),
		int32Field("LastPlayTime", 0),
		stringField("FlatpakAppID", ""),
		{Type: vdfMap, Key: []byte("tags"), End: vdfEnd},
	}
}

// updateEntry points an entry at this launcher, keeping its id, its name (the player may have renamed it), its own
// launch options and every other field
func (s *steam) updateEntry(entry *vdfNode, t steamTarget) {
	if strings.TrimSpace(field(entry.Fields, "AppName").str()) == "" {
		entry.Fields = setString(entry.Fields, "AppName", steamAppName)
	}
	entry.Fields = setString(entry.Fields, "Exe", t.Exe)
	entry.Fields = setString(entry.Fields, "StartDir", t.StartDir)
	if t.Icon != "" {
		entry.Fields = setString(entry.Fields, "icon", t.Icon)
	}
	opts := field(entry.Fields, "LaunchOptions").str()
	// An older copy's flatpak-spawn and path go; what the player added after them stays
	if rest, ok := strings.CutPrefix(opts, "--host \""); ok {
		if end := strings.IndexByte(rest, '"'); end >= 0 {
			opts = strings.TrimSpace(rest[end+1:])
		}
	}
	if t.LaunchPrefix != "" {
		opts = strings.TrimSpace(t.LaunchPrefix + " " + opts)
	}
	if opts != field(entry.Fields, "LaunchOptions").str() {
		entry.Fields = setString(entry.Fields, "LaunchOptions", opts)
	}
}

// writeArt puts the art in the grid folder under id, in place of any other picture in those slots, and the logo's
// position when Steam has none for it
func (s *steam) writeArt(grid string, id uint32) error {
	if s.artDir == "" || !isDir(s.artDir) {
		return nil
	}
	if err := os.MkdirAll(grid, 0o755); err != nil {
		return err
	}
	name := strconv.FormatUint(uint64(id), 10)
	for _, a := range steamGridArt {
		src := filepath.Join(s.artDir, a.file)
		b, err := os.ReadFile(src)
		if err != nil {
			if errors.Is(err, fs.ErrNotExist) {
				continue
			}
			return err
		}
		for _, ext := range steamImageExts {
			if other := filepath.Join(grid, name+a.slot+ext); ext != a.ext {
				if err := os.Remove(other); err != nil && !errors.Is(err, fs.ErrNotExist) {
					return err
				}
			}
		}
		if err := writeFileAtomic(filepath.Join(grid, name+a.slot+a.ext), b); err != nil {
			return err
		}
	}
	if pos := filepath.Join(grid, name+".json"); !isFile(pos) {
		if err := writeFileAtomic(pos, []byte(steamLogoPosition)); err != nil {
			return err
		}
	}
	return nil
}

// isFile reports whether p is a regular file
func isFile(p string) bool {
	info, err := os.Stat(p)
	return err == nil && info.Mode().IsRegular()
}

// writeFileAtomic writes b to file under another name first and renames it into place, so a reader (or a crash)
// sees the old file or the new one, never half of one. It keeps the old file's permissions.
func writeFileAtomic(file string, b []byte) error {
	mode := os.FileMode(0o644)
	if info, err := os.Stat(file); err == nil {
		mode = info.Mode().Perm()
	}
	tmp, err := os.CreateTemp(filepath.Dir(file), "."+filepath.Base(file)+".*.tmp")
	if err != nil {
		return err
	}
	_, err = tmp.Write(b)
	if err == nil {
		err = tmp.Sync()
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Chmod(tmp.Name(), mode)
	}
	if err == nil {
		err = os.Rename(tmp.Name(), file)
	}
	if err != nil {
		os.Remove(tmp.Name())
	}
	return err
}

// copyFileAtomic copies src over dst, atomically
func copyFileAtomic(src, dst string) error {
	b, err := os.ReadFile(src)
	if err != nil {
		return err
	}
	return writeFileAtomic(dst, b)
}
