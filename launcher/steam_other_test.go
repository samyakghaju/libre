//go:build !windows

package main

import (
	"runtime"
	"testing"
)

func TestAnySteamProcess(t *testing.T) {
	cases := []struct {
		goos  string
		names []string
		want  bool
	}{
		{"linux", []string{"systemd", "bash", "steam", ""}, true},
		{"linux", []string{"steamwebhelper", "steam-runtime-l", "steamos-session"}, false},
		{"darwin", []string{"launchd", "steam_osx"}, true},
		{"darwin", []string{"Steam"}, true},
		{"darwin", []string{"Steam Helper", "steamwebhelper"}, false},
	}
	for _, c := range cases {
		if got := anySteamProcess(c.names, c.goos); got != c.want {
			t.Errorf("%s %q: %v", c.goos, c.names, got)
		}
	}
	// This computer's processes can be listed (Steam itself is never touched)
	if names, err := processNames(runtime.GOOS); err != nil || len(names) == 0 {
		t.Errorf("the processes: %d, %v", len(names), err)
	}
}
