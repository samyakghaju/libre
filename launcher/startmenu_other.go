//go:build !windows

package main

import "errors"

// The Start menu is Windows' (startmenu_windows.go); elsewhere the shortcut is only written in tests, into a folder
// they name

func startMenuProgramsDir() (string, error) {
	return "", errors.New("the Start menu is Windows'")
}

func volumeOf(string) volumeInfo { return volumeInfo{DriveType: driveFixed} }
