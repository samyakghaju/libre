//go:build windows

package main

import (
	"os/exec"
	"syscall"
)

// runHidden runs a program with no console window (the app has none to share) and returns what it printed
func runHidden(name string, args ...string) ([]byte, error) {
	cmd := exec.Command(name, args...)
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: createNoWindow, HideWindow: true}
	return cmd.CombinedOutput()
}
