//go:build !windows

package main

import "os/exec"

// runHidden runs a program and returns what it printed (the helper is built on Windows only)
func runHidden(name string, args ...string) ([]byte, error) {
	return exec.Command(name, args...).CombinedOutput()
}
