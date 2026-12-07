package main

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf16"
)

const testExe = `C:\Users\Player\Games\LibreCorsa\LibreCorsa.exe`

func TestShellLinkHeader(t *testing.T) {
	b, err := startMenuLink(testExe, volumeInfo{DriveType: driveFixed, Serial: 0x1234ABCD, Label: "OS"}).marshal()
	if err != nil {
		t.Fatal(err)
	}
	// [MS-SHLLINK] 2.1: HeaderSize, then the CLSID 00021401-0000-0000-C000-000000000046
	if got := binary.LittleEndian.Uint32(b); got != 0x4C {
		t.Errorf("HeaderSize %#x", got)
	}
	if want := []byte{0x01, 0x14, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}; !bytes.Equal(b[4:20], want) {
		t.Errorf("LinkCLSID % x", b[4:20])
	}
	// HasLinkInfo | HasName | HasWorkingDir | HasIconLocation | IsUnicode, and no LinkTargetIDList
	if got := binary.LittleEndian.Uint32(b[20:]); got != 0x02|0x04|0x10|0x40|0x80 {
		t.Errorf("LinkFlags %#x", got)
	}
	if got := binary.LittleEndian.Uint32(b[60:]); got != 1 {
		t.Errorf("ShowCommand %d, not SW_SHOWNORMAL", got)
	}
	// Reserved fields and the hot key are zero; the LinkInfo starts right after the header
	if !bytes.Equal(b[64:76], make([]byte, 12)) {
		t.Errorf("HotKey and reserved % x", b[64:76])
	}
	info := b[0x4C:]
	size := binary.LittleEndian.Uint32(info)
	// An ASCII path: the LinkInfo has no Unicode copy, as Windows writes it
	if hs := binary.LittleEndian.Uint32(info[4:]); hs != 0x1C {
		t.Errorf("LinkInfoHeaderSize %#x", hs)
	}
	if fl := binary.LittleEndian.Uint32(info[8:]); fl != 1 {
		t.Errorf("LinkInfoFlags %#x", fl)
	}
	if vo := binary.LittleEndian.Uint32(info[12:]); vo != 0x1C {
		t.Errorf("VolumeIDOffset %#x", vo)
	}
	if net := binary.LittleEndian.Uint32(info[20:]); net != 0 {
		t.Errorf("CommonNetworkRelativeLinkOffset %#x", net)
	}
	// The path is where its offset says, NUL-terminated, and the empty CommonPathSuffix ends the LinkInfo
	base := binary.LittleEndian.Uint32(info[16:])
	if got := cString(info, int(base)); got != testExe {
		t.Errorf("LocalBasePath %q", got)
	}
	suffix := binary.LittleEndian.Uint32(info[24:])
	if suffix+1 != size || info[suffix] != 0 {
		t.Errorf("CommonPathSuffix at %d (LinkInfo %d bytes): not the empty string ending the LinkInfo", suffix, size)
	}
	// The VolumeID: its size, DRIVE_FIXED, the serial, the label right after its 16 bytes
	vol := info[0x1C:]
	if binary.LittleEndian.Uint32(vol) != 16+3 || binary.LittleEndian.Uint32(vol[4:]) != 3 || binary.LittleEndian.Uint32(vol[8:]) != 0x1234ABCD ||
		binary.LittleEndian.Uint32(vol[12:]) != 16 || string(vol[16:19]) != "OS\x00" {
		t.Errorf("VolumeID % x", vol[:19])
	}
	// StringData follows the LinkInfo: the description first, its count in characters, then UTF-16LE
	strs := b[0x4C+size:]
	if n := binary.LittleEndian.Uint16(strs); int(n) != len(startMenuDescription) || utf16String(strs[2:2+2*n]) != startMenuDescription {
		t.Errorf("NAME_STRING % x", strs[:16])
	}
	// The file ends with the TerminalBlock
	if !bytes.Equal(b[len(b)-4:], []byte{0, 0, 0, 0}) {
		t.Errorf("no TerminalBlock: % x", b[len(b)-4:])
	}
}

// A path that isn't ASCII is in the LinkInfo in Unicode too, after the code page's copy
func TestShellLinkUnicodePath(t *testing.T) {
	exe := `D:\Oyunlar\Çağla\LibreCorsa\LibreCorsa.exe`
	b, err := startMenuLink(exe, volumeInfo{}).marshal()
	if err != nil {
		t.Fatal(err)
	}
	info := b[0x4C:]
	size := binary.LittleEndian.Uint32(info)
	if hs := binary.LittleEndian.Uint32(info[4:]); hs != 0x24 {
		t.Errorf("LinkInfoHeaderSize %#x", hs)
	}
	if vo := binary.LittleEndian.Uint32(info[12:]); vo != 0x24 {
		t.Errorf("VolumeIDOffset %#x", vo)
	}
	base := binary.LittleEndian.Uint32(info[16:])
	if got := cString(info, int(base)); got != `D:\Oyunlar\?a?la\LibreCorsa\LibreCorsa.exe` {
		t.Errorf("LocalBasePath %q", got)
	}
	baseW := binary.LittleEndian.Uint32(info[28:])
	if baseW != binary.LittleEndian.Uint32(info[24:])+1 {
		t.Errorf("LocalBasePathUnicode at %d, not right after the CommonPathSuffix", baseW)
	}
	if got := utf16CString(info, int(baseW)); got != exe {
		t.Errorf("LocalBasePathUnicode %q", got)
	}
	suffixW := binary.LittleEndian.Uint32(info[32:])
	if suffixW+2 != size || info[suffixW] != 0 || info[suffixW+1] != 0 {
		t.Errorf("CommonPathSuffixUnicode at %d (LinkInfo %d bytes): not the empty string ending the LinkInfo", suffixW, size)
	}
}

func TestShellLinkRoundTrip(t *testing.T) {
	for _, exe := range []string{
		testExe,
		// Not ASCII: the Unicode copy is exact, the ANSI one '?' for what isn't ASCII
		`D:\Oyunlar\Çağla's games\LibreCorsa\LibreCorsa.exe`,
		`E:\レース\LibreCorsa\LibreCorsa.exe`,
	} {
		vol := volumeInfo{DriveType: driveFixed, Serial: 0xCAFEF00D, Label: "Games"}
		b, err := startMenuLink(exe, vol).marshal()
		if err != nil {
			t.Fatalf("%s: %v", exe, err)
		}
		l, err := parseShellLink(b)
		if err != nil {
			t.Fatalf("%s: %v", exe, err)
		}
		dir := exe[:strings.LastIndex(exe, `\`)]
		if l.Target != exe || l.WorkingDir != dir || l.IconLocation != exe || l.IconIndex != 0 || l.Description != startMenuDescription {
			t.Errorf("%s: read back %+v", exe, l)
		}
		if l.HasIDList || l.Arguments != "" || l.RelativePath != "" || !l.ExtraDataTerminatedOK {
			t.Errorf("%s: more than was written: %+v", exe, l)
		}
		if l.Volume != vol {
			t.Errorf("%s: volume %+v", exe, l.Volume)
		}
		if l.FileAttributes != 0x20 || l.ShowCommand != 1 {
			t.Errorf("%s: attributes %#x, show %d", exe, l.FileAttributes, l.ShowCommand)
		}
		wantANSI := string(ansi(exe))
		if l.TargetANSI != wantANSI || len([]rune(wantANSI)) != len([]rune(exe)) {
			t.Errorf("%s: ANSI path %q", exe, l.TargetANSI)
		}
	}
}

func TestWindowsDir(t *testing.T) {
	for in, want := range map[string]string{testExe: `C:\Users\Player\Games\LibreCorsa`, `C:\LibreCorsa.exe`: `C:\`, `D:\a\b`: `D:\a`} {
		if got := windowsDir(in); got != want {
			t.Errorf("windowsDir(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestShellLinkRefusesOtherTargets(t *testing.T) {
	for _, exe := range []string{`\\server\share\LibreCorsa.exe`, `LibreCorsa.exe`, `/home/p/librecorsa`, "C:\\a\x00b.exe", ""} {
		if _, err := (shellLink{Target: exe}).marshal(); err == nil {
			t.Errorf("%q: a shortcut to a target it can't name by a drive path", exe)
		}
	}
	long := `C:\` + strings.Repeat("a", maxLinkString) + `\LibreCorsa.exe`
	if _, err := startMenuLink(long, volumeInfo{}).marshal(); err == nil {
		t.Error("a working folder longer than a StringData holds")
	}
}

func TestParseShellLinkRefusesOtherFiles(t *testing.T) {
	good, _ := startMenuLink(testExe, volumeInfo{}).marshal()
	for name, b := range map[string][]byte{
		"empty":          nil,
		"short":          good[:40],
		"other CLSID":    append(append(append([]byte{}, good[:4]...), make([]byte, 16)...), good[20:]...),
		"cut LinkInfo":   good[:0x4C+20],
		"cut StringData": good[:len(good)-10],
	} {
		if _, err := parseShellLink(b); err == nil {
			t.Errorf("%s: read as a shortcut", name)
		}
	}
}

// shellRewritten is a shortcut as the shell may save it again after opening it: a LinkTargetIDList before the
// LinkInfo, and extra data blocks after the strings
func shellRewritten(t *testing.T, b []byte) []byte {
	t.Helper()
	out := append([]byte{}, b[:0x4C]...)
	binary.LittleEndian.PutUint32(out[20:], binary.LittleEndian.Uint32(b[20:])|linkHasLinkTargetIDList)
	// An IDList of one made-up item, then its TerminalID
	item := []byte{6, 0, 0x1F, 0x50, 0xAA, 0xBB}
	idList := append(append([]byte{}, item...), 0, 0)
	out = binary.LittleEndian.AppendUint16(out, uint16(len(idList)))
	out = append(out, idList...)
	out = append(out, b[0x4C:len(b)-4]...)
	// A made-up 12-byte extra data block, then the TerminalBlock
	out = append(out, 12, 0, 0, 0, 0x03, 0, 0, 0xA0, 1, 2, 3, 4)
	return append(out, 0, 0, 0, 0)
}

func TestOpensLauncher(t *testing.T) {
	b, _ := startMenuLink(testExe, volumeInfo{}).marshal()
	if !opensLauncher(b, testExe) || !opensLauncher(b, strings.ToUpper(testExe)) {
		t.Error("the launcher's own shortcut doesn't open it")
	}
	if !opensLauncher(shellRewritten(t, b), testExe) {
		t.Error("a shortcut the shell saved again no longer opens the launcher")
	}
	if opensLauncher(b, `C:\Elsewhere\LibreCorsa\LibreCorsa.exe`) {
		t.Error("a shortcut to another folder's launcher opens this one")
	}
	if opensLauncher([]byte("not a shortcut"), testExe) {
		t.Error("garbage opens the launcher")
	}
	// Another working folder or icon is written again
	other := startMenuLink(testExe, volumeInfo{})
	other.WorkingDir = `C:\`
	ob, _ := other.marshal()
	if opensLauncher(ob, testExe) {
		t.Error("a shortcut starting elsewhere counts as the launcher's")
	}
}

func TestPlaceStartMenuEntry(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Start Menu", "Programs")
	file := filepath.Join(dir, startMenuLinkName)
	wrote, err := placeStartMenuEntry(dir, testExe, volumeInfo{})
	if err != nil || !wrote {
		t.Fatalf("first start: wrote %v, %v", wrote, err)
	}
	first, _ := os.ReadFile(file)
	if !opensLauncher(first, testExe) {
		t.Fatal("the shortcut written doesn't open the launcher")
	}
	info, _ := os.Stat(file)

	// The next start leaves it, and one the shell saved again too
	if wrote, err := placeStartMenuEntry(dir, testExe, volumeInfo{}); wrote || err != nil {
		t.Errorf("second start: wrote %v, %v", wrote, err)
	}
	if again, _ := os.Stat(file); !again.ModTime().Equal(info.ModTime()) {
		t.Error("the shortcut was written again")
	}
	if err := os.WriteFile(file, shellRewritten(t, first), 0o644); err != nil {
		t.Fatal(err)
	}
	if wrote, _ := placeStartMenuEntry(dir, testExe, volumeInfo{}); wrote {
		t.Error("a shortcut the shell saved again was written over")
	}

	// The folder moved: the shortcut follows it
	moved := `D:\LibreCorsa\LibreCorsa.exe`
	if wrote, err := placeStartMenuEntry(dir, moved, volumeInfo{}); !wrote || err != nil {
		t.Fatalf("moved: wrote %v, %v", wrote, err)
	}
	b, _ := os.ReadFile(file)
	if !opensLauncher(b, moved) {
		t.Error("the shortcut didn't follow the folder")
	}
	// Nothing else is left in the folder
	if entries, _ := os.ReadDir(dir); len(entries) != 1 {
		t.Errorf("the folder holds %d entries", len(entries))
	}
	// A target it can't name leaves the folder as it was
	if _, err := placeStartMenuEntry(dir, `\\server\LibreCorsa.exe`, volumeInfo{}); err == nil {
		t.Error("wrote a shortcut to a network path")
	}
	if after, _ := os.ReadFile(file); !bytes.Equal(after, b) {
		t.Error("a failed write changed the shortcut")
	}
}

// The Description is stored as UTF-16 code units: a character outside the BMP counts twice
func TestShellLinkCountsUTF16Units(t *testing.T) {
	l := startMenuLink(testExe, volumeInfo{})
	l.Description = "LibreCorsa 🏁"
	b, err := l.marshal()
	if err != nil {
		t.Fatal(err)
	}
	p, err := parseShellLink(b)
	if err != nil || p.Description != l.Description {
		t.Errorf("read back %q, %v", p.Description, err)
	}
	if n := len(utf16.Encode([]rune(l.Description))); n != len([]rune(l.Description))+1 {
		t.Fatalf("test string: %d units", n)
	}
}
