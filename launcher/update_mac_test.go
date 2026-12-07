//go:build darwin

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// An update puts the macOS app in place as the release's .zip holds it, unpacked by unpackUpdate, and copied by
// copyTree when the update folder is on another disk than the app. The app's code signature, made with the hardened
// runtime as a release's is (build.mjs signApp), and its stapled notarisation ticket must come through whole. Neither
// lives in a link or an extended attribute, which an update doesn't carry: the launcher's signature is inside its
// Mach-O, every other file is sealed by its hash in Contents/_CodeSignature/CodeResources, and the ticket is the file
// Contents/CodeResources. (Nor does the download add a quarantine attribute: only a sandboxed app, or one that asks
// with LSFileQuarantineEnabled, has the files it writes quarantined, so the new app starts without Gatekeeper.)
//
// With LAUNCHER_UPDATE_ARCHIVE set to a release's macOS .zip, it checks that archive instead, and its stapled ticket
// with stapler: the release workflow does, with the notarised app.
func TestUpdateKeepsMacSignature(t *testing.T) {
	if _, err := exec.LookPath("codesign"); err != nil {
		t.Skip("codesign isn't here")
	}
	dir := t.TempDir()
	archive := os.Getenv("LAUNCHER_UPDATE_ARCHIVE")
	release := archive != ""
	if !release {
		archive = filepath.Join(dir, "LibreCorsa.zip")
		packRelease(t, signedTestApp(t, filepath.Join(dir, "built")), archive)
	}

	staged := filepath.Join(dir, "staged")
	if err := unpackUpdate(archive, "zip", "LibreCorsa.app", staged); err != nil {
		t.Fatal(err)
	}
	app := filepath.Join(staged, "LibreCorsa.app")
	checkMacSignature(t, app, release)

	copied := filepath.Join(dir, "copied", "LibreCorsa.app")
	if err := copyTree(app, copied); err != nil {
		t.Fatal(err)
	}
	checkMacSignature(t, copied, release)
}

// signedTestApp lays out a small LibreCorsa.app in dir and signs it as build.mjs signApp does, ad hoc: a program in
// Resources first, then the app, both with the hardened runtime. The ticket stapler would add after notarisation is
// stood in for by a file of the same name.
func signedTestApp(t *testing.T, dir string) string {
	t.Helper()
	// This test's own binary is the Mach-O: the launcher, and a program the converter might bring
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	app := filepath.Join(dir, "LibreCorsa.app")
	files := map[string]string{
		"Contents/Info.plist": `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>librecorsa</string>
<key>CFBundleIdentifier</key><string>org.librecorsa.launcher.test</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>
`,
		"Contents/Resources/game/index.html":   "<!doctype html><title>LibreCorsa</title>",
		"Contents/Resources/converter/run.sh":  "#!/bin/sh\necho converting\n",
		"Contents/Resources/converter/a/b.mjs": "export {};\n",
	}
	for name, content := range files {
		writeTestFile(t, filepath.Join(app, filepath.FromSlash(name)), content)
	}
	if err := os.Chmod(filepath.Join(app, "Contents/Resources/converter/run.sh"), 0o755); err != nil {
		t.Fatal(err)
	}
	program := filepath.Join(app, "Contents/Resources/converter/bin/tool")
	for _, p := range []string{filepath.Join(app, "Contents/MacOS/librecorsa"), program} {
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := copyRegular(exe, p, 0o755); err != nil {
			t.Fatal(err)
		}
	}
	for _, p := range []string{program, app} {
		runTool(t, "codesign", "--force", "--sign", "-", "--timestamp=none", "--options", "runtime", p)
	}
	writeTestFile(t, filepath.Join(app, "Contents", "CodeResources"), "a stand-in for a stapled ticket")
	checkMacSignature(t, app, false)
	return app
}

// packRelease packs app as a release does (tools/release pack)
func packRelease(t *testing.T, app, archive string) {
	t.Helper()
	if _, err := exec.LookPath("go"); err != nil {
		t.Skip("go isn't on PATH, for tools/release")
	}
	runTool(t, "go", "run", "./tools/release", "pack", "--out", archive, app)
}

// checkMacSignature fails unless app's signature is whole and made with the hardened runtime, and, for a release,
// unless it carries its notarisation ticket
func checkMacSignature(t *testing.T, app string, release bool) {
	t.Helper()
	runTool(t, "codesign", "--verify", "--deep", "--strict", "--verbose=2", app)
	if info := runTool(t, "codesign", "--display", "--verbose=2", app); !strings.Contains(info, "runtime") {
		t.Errorf("%s isn't signed with the hardened runtime:\n%s", app, info)
	}
	if release {
		runTool(t, "xcrun", "stapler", "validate", app)
	}
}

func writeTestFile(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

// runTool runs a command and returns what it printed (both streams), failing the test if it fails
func runTool(t *testing.T, name string, args ...string) string {
	t.Helper()
	out, err := exec.Command(name, args...).CombinedOutput()
	if err != nil {
		t.Fatalf("%s %s: %v\n%s", name, strings.Join(args, " "), err, out)
	}
	return string(out)
}
