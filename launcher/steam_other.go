//go:build !windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
)

// The registry is Windows'
func steamRegistryPath() string { return "" }

// steamProcessNames are the names Steam's client runs by: steam on Linux (the Steam Deck too), steam_osx (and Steam,
// which Heroic looks for) on macOS
func steamProcessNames(goos string) []string {
	if goos == "darwin" {
		return []string{"steam_osx", "Steam"}
	}
	return []string{"steam"}
}

// steamRunning reports whether Steam's client runs: on Linux from each process's name in /proc, on macOS from ps
func steamRunning() (bool, error) {
	names, err := processNames(runtime.GOOS)
	if err != nil {
		return false, err
	}
	return anySteamProcess(names, runtime.GOOS), nil
}

// anySteamProcess reports whether one of the processes' names is Steam's
func anySteamProcess(names []string, goos string) bool {
	want := steamProcessNames(goos)
	for _, n := range names {
		for _, w := range want {
			if strings.TrimSpace(n) == w {
				return true
			}
		}
	}
	return false
}

// processNames are the names of the processes running: /proc/<pid>/comm on Linux, ps elsewhere
func processNames(goos string) ([]string, error) {
	if goos == "linux" {
		comms, err := filepath.Glob("/proc/[0-9]*/comm")
		if err != nil {
			return nil, err
		}
		names := make([]string, 0, len(comms))
		for _, c := range comms {
			// A process that ended since the glob has no file any more
			if b, err := os.ReadFile(c); err == nil {
				names = append(names, strings.TrimSpace(string(b)))
			}
		}
		return names, nil
	}
	// -c: the program's name only, not its path or arguments
	out, err := exec.Command("/bin/ps", "-axc", "-o", "comm=").Output()
	if err != nil {
		return nil, err
	}
	return strings.Split(string(out), "\n"), nil
}
