package main

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
)

// The relay's wheel helper (scripts/ffb-bridge/FfbHelper.cs): a release carries ffb/FfbHelper.exe, built with the
// C# compiler that ships with Windows (.NET Framework 4.x), and its source beside it. Without the exe (a clone, or a
// release built off Windows) the app builds the source once with that compiler into its own folder, named by the
// source's hash, so a changed source is built again. Nothing is downloaded.

// ffbHelperFor finds the helper for the relay: a command maker, or (nil and) the status that says why there is none
func ffbHelperFor(exeDir string, clone bool, logf func(string, ...any)) (func() (*exec.Cmd, error), *helperStatus) {
	if runtime.GOOS != "windows" {
		logf("Force feedback through the bridge needs Windows; the app's bridge relays telemetry only.")
		return nil, &helperStatus{Error: strPtr(telemetryOnlyMessage)}
	}
	exe, src := ffbHelperFiles(exeDir, clone)
	if exe != "" {
		return func() (*exec.Cmd, error) { return exec.Command(exe), nil }, nil
	}
	if src == "" {
		logf("No force feedback helper (ffb/FfbHelper.exe or its source) beside the app: the app's bridge relays telemetry only.")
		return nil, &helperStatus{Error: strPtr("Telemetry only: the desktop app's force feedback helper is missing")}
	}
	b := &helperBuild{src: src, dir: filepath.Join(configDir(), "ffb"), logf: logf, done: make(chan struct{})}
	go b.run()
	return b.command, nil
}

// ffbHelperFiles is the release's built helper, else the helper's source to build (in a clone, the repository's)
func ffbHelperFiles(exeDir string, clone bool) (exe, src string) {
	if !clone && exeDir != "" {
		if p := filepath.Join(exeDir, "ffb", "FfbHelper.exe"); isFile(p) {
			return p, ""
		}
		if p := filepath.Join(exeDir, "ffb", "FfbHelper.cs"); isFile(p) {
			return "", p
		}
		return "", ""
	}
	if p, err := filepath.Abs(filepath.Join("..", "scripts", "ffb-bridge", "FfbHelper.cs")); err == nil && isFile(p) {
		return "", p
	}
	return "", ""
}

// helperBuild builds the helper from its source in the background, once
type helperBuild struct {
	src, dir string
	logf     func(string, ...any)
	done     chan struct{}
	once     sync.Once
	exe      string
	err      error
}

func (b *helperBuild) run() {
	b.once.Do(func() {
		defer close(b.done)
		b.exe, b.err = buildFfbHelper(b.src, b.dir, b.logf)
		if b.err != nil {
			b.logf("Building the force feedback helper failed: %v", b.err)
		}
	})
}

// command is the helper's command once it is built
func (b *helperBuild) command() (*exec.Cmd, error) {
	select {
	case <-b.done:
	default:
		return nil, errors.New("the helper is still being built; it is tried again in a few seconds")
	}
	if b.err != nil {
		return nil, b.err
	}
	return exec.Command(b.exe), nil
}

// buildFfbHelper builds src into dir as FfbHelper-<hash>.exe, unless that is there already
func buildFfbHelper(src, dir string, logf func(string, ...any)) (string, error) {
	body, err := os.ReadFile(src)
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(body)
	exe := filepath.Join(dir, "FfbHelper-"+hex.EncodeToString(sum[:6])+".exe")
	if isFile(exe) {
		return exe, nil
	}
	csc := findCsc(os.Getenv("WINDIR"))
	if csc == "" {
		return "", errors.New("the .NET Framework 4 C# compiler (csc.exe) was not found; it ships with Windows 10 and 11")
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	logf("Building the force feedback helper from %s …", src)
	tmp := exe + ".part.exe"
	out, err := runHidden(csc, "-nologo", "-optimize+", "-target:exe", "-out:"+tmp, src)
	if err != nil {
		os.Remove(tmp)
		return "", fmt.Errorf("%v: %s", err, strings.TrimSpace(string(out)))
	}
	if err := os.Rename(tmp, exe); err != nil {
		return "", err
	}
	// Older builds go (one still running stays until the next start)
	if old, _ := filepath.Glob(filepath.Join(dir, "FfbHelper-*.exe")); len(old) > 0 {
		for _, p := range old {
			if p != exe {
				os.Remove(p)
			}
		}
	}
	return exe, nil
}

// findCsc is the .NET Framework 4 C# compiler Windows ships, 64-bit first ("" when there is none)
func findCsc(windir string) string {
	if windir == "" {
		windir = `C:\Windows`
	}
	for _, fw := range []string{"Framework64", "Framework"} {
		if p := filepath.Join(windir, "Microsoft.NET", fw, "v4.0.30319", "csc.exe"); isFile(p) {
			return p
		}
	}
	return ""
}
