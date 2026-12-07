package main

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// On Windows a release is a folder unpacked anywhere, as on Linux (desktopentry.go). So each start of a release puts
// Nepal Racing in the player's Start menu: a shortcut, LibreCorsa.lnk, in their own Programs folder
// (FOLDERID_Programs, %AppData%\Microsoft\Windows\Start Menu\Programs), to the running LibreCorsa.exe, starting in its
// folder, with its icon. Windows search finds the game by it, and Playnite's "scan for installed programs" lists it.
// The shortcut is written again only when it doesn't open this LibreCorsa.exe, so it follows the folder when it moves.

// startMenuLinkName is the shortcut's file name, which is also the name the Start menu shows
const startMenuLinkName = "LibreCorsa.lnk"

// startMenuDescription is the shortcut's comment (the tooltip), as librecorsa.desktop's
const startMenuDescription = "Open-source racing simulator"

// windowsDir is the folder of a Windows path, whichever system reads it (filepath.Dir splits at `\` on Windows only):
// `C:\a\b.exe` → `C:\a`, `C:\b.exe` → `C:\`
func windowsDir(p string) string {
	i := strings.LastIndexByte(p, '\\')
	if i < 0 {
		return p
	}
	if i == 2 && p[1] == ':' {
		return p[:3]
	}
	return p[:i]
}

// startMenuLink is the shortcut to the launcher at exe, on the drive vol
func startMenuLink(exe string, vol volumeInfo) shellLink {
	return shellLink{
		Target:       exe,
		WorkingDir:   windowsDir(exe),
		IconLocation: exe,
		IconIndex:    0,
		Description:  startMenuDescription,
		Volume:       vol,
	}
}

// opensLauncher reports whether the shortcut file b opens exe, from its folder, with its icon. One the shell has
// rewritten (with a LinkTargetIDList, extra data) still does when its LinkInfo names exe. Windows paths are matched
// without regard to case.
func opensLauncher(b []byte, exe string) bool {
	l, err := parseShellLink(b)
	if err != nil {
		return false
	}
	return strings.EqualFold(l.Target, exe) && strings.EqualFold(l.WorkingDir, windowsDir(exe)) && strings.EqualFold(l.IconLocation, exe)
}

// placeStartMenuEntry writes the shortcut to exe into dir (the Programs folder), unless the one there already opens
// it. It reports whether it wrote one.
func placeStartMenuEntry(dir, exe string, vol volumeInfo) (bool, error) {
	file := filepath.Join(dir, startMenuLinkName)
	if have, err := os.ReadFile(file); err == nil && opensLauncher(have, exe) {
		return false, nil
	}
	b, err := startMenuLink(exe, vol).marshal()
	if err != nil {
		return false, err
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return false, err
	}
	// Written whole under another name first, so the Start menu never lists half a shortcut
	tmp, err := os.CreateTemp(dir, ".LibreCorsa-*.lnk.tmp")
	if err != nil {
		return false, err
	}
	_, err = tmp.Write(b)
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err == nil {
		err = os.Rename(tmp.Name(), file)
	}
	if err != nil {
		os.Remove(tmp.Name())
		return false, err
	}
	return true, nil
}

// installStartMenuEntry puts the release's launcher at exe in the player's Start menu (Windows), when it isn't there
// as it should be
func installStartMenuEntry(exe string) {
	dir, err := startMenuProgramsDir()
	if err != nil {
		fmt.Fprintf(os.Stderr, "Couldn't find the Start menu's folder: %v\n", err)
		return
	}
	wrote, err := placeStartMenuEntry(dir, exe, volumeOf(exe))
	if err != nil {
		fmt.Fprintf(os.Stderr, "Couldn't add Nepal Racing to the Start menu: %v\n", err)
		return
	}
	if wrote {
		fmt.Printf("Added LibreCorsa to the Start menu (%s)\n", filepath.Join(dir, startMenuLinkName))
	}
}
