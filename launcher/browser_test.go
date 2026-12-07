package main

import (
	"flag"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestBrowserCandidates(t *testing.T) {
	env := map[string]string{"ProgramFiles": `C:\Program Files`, "LocalAppData": `C:\Users\p\AppData\Local`}
	getenv := func(k string) string { return env[k] }
	cases := map[string][]string{
		"darwin":  {"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Users/p/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"},
		"windows": {`C:\Program Files\Google\Chrome\Application\chrome.exe`, `C:\Users\p\AppData\Local\Microsoft\Edge\Application\msedge.exe`},
		"linux":   {"/opt/google/chrome/chrome", "/snap/bin/chromium", "/Users/p/.local/share/flatpak/exports/bin/com.google.Chrome"},
	}
	for goos, want := range cases {
		got := browserCandidates(goos, getenv, "/Users/p")
		// Joined by this system's separator when the tests run on Windows; macOS and Linux only ever see slashes
		if goos != "windows" {
			for i := range got {
				got[i] = filepath.ToSlash(got[i])
			}
		}
		for _, w := range want {
			if !slices.Contains(got, w) {
				t.Errorf("%s: %q not among %v", goos, w, got)
			}
		}
		if !strings.Contains(strings.ToLower(got[0]), "chrome") {
			t.Errorf("%s: Chrome isn't first: %v", goos, got)
		}
	}
}

// appWindow is what every start of the game's window begins with
var appWindow = []string{"--app=http://127.0.0.1:47826/play", "--user-data-dir=/p", "--no-first-run", "--no-default-browser-check", "--disable-features=Translate"}

// fullRate is what keeps the game at full rate behind other windows, on every system
var fullRate = []string{"--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"}

func TestChromiumArgs(t *testing.T) {
	cases := map[string][]string{
		// Chrome picks the GPU itself on these two: all of it on a laptop's faster one
		"windows": slices.Concat(appWindow, fullRate, []string{"--force_high_performance_gpu"}),
		"darwin":  slices.Concat(appWindow, fullRate, []string{"--force_high_performance_gpu"}),
		"linux":   slices.Concat(appWindow, fullRate),
	}
	for goos, want := range cases {
		got := chromiumArgs(goos, "http://127.0.0.1:47826/play", "/p", false)
		if !slices.Equal(got, want) {
			t.Errorf("%s: chromiumArgs = %v\nwant %v", goos, got, want)
		}
		// --fullscreen: the same window, full screen
		got = chromiumArgs(goos, "http://127.0.0.1:47826/play", "/p", true)
		if !slices.Equal(got, slices.Concat(want, []string{"--start-fullscreen"})) {
			t.Errorf("%s: chromiumArgs full screen = %v", goos, got)
		}
	}
}

func TestFullRateArgsNeverUncap(t *testing.T) {
	// Tearing and a GPU flat out are the player's choice (-uncapped-fps), never a default
	for _, goos := range []string{"windows", "darwin", "linux"} {
		for _, a := range chromiumArgs(goos, "u", "/p", true) {
			if strings.Contains(a, "vsync") || strings.Contains(a, "frame-rate") {
				t.Errorf("%s: %s by default", goos, a)
			}
		}
	}
}

func TestWebGPUArgs(t *testing.T) {
	if got := webgpuArgs("linux", false); got != nil {
		t.Errorf("off: webgpuArgs = %v, want none", got)
	}
	for _, goos := range []string{"windows", "darwin"} {
		if got := webgpuArgs(goos, true); got != nil {
			t.Errorf("%s: webgpuArgs = %v, want none (WebGPU is on there already)", goos, got)
		}
	}
	got := chromiumArgs("linux", "http://127.0.0.1:47826/play", "/p", false, webgpuArgs("linux", true)...)
	want := slices.Concat(appWindow, fullRate, []string{"--enable-unsafe-webgpu", "--enable-features=Vulkan"})
	if !slices.Equal(got, want) {
		t.Errorf("linux on: chromiumArgs = %v", got)
	}
}

func TestUncappedFPSArgs(t *testing.T) {
	if got := uncappedFPSArgs(false); got != nil {
		t.Errorf("off: uncappedFPSArgs = %v, want none", got)
	}
	if got := uncappedFPSArgs(true); !slices.Equal(got, []string{"--disable-gpu-vsync", "--disable-frame-rate-limit"}) {
		t.Errorf("on: uncappedFPSArgs = %v", got)
	}
}

func TestBrowserSwitchFlags(t *testing.T) {
	uncapped := []string{"--disable-gpu-vsync", "--disable-frame-rate-limit"}
	cases := []struct {
		args []string
		goos string
		want []string
	}{
		{nil, "windows", nil},
		{[]string{"-uncapped-fps"}, "windows", uncapped},
		{[]string{"--uncapped-fps"}, "darwin", uncapped},
		{[]string{"--uncapped-fps=false"}, "linux", nil},
		// WebGPU's switches are Linux's alone; the frame rate's go everywhere
		{[]string{"-webgpu", "-uncapped-fps"}, "windows", uncapped},
		{[]string{"-webgpu", "-uncapped-fps"}, "linux", slices.Concat([]string{"--enable-unsafe-webgpu", "--enable-features=Vulkan"}, uncapped)},
	}
	for _, c := range cases {
		fs := flag.NewFlagSet("librecorsa", flag.ContinueOnError)
		switches := browserSwitchFlags(fs)
		if err := fs.Parse(c.args); err != nil {
			t.Fatalf("%v: %v", c.args, err)
		}
		if got := switches(c.goos); !slices.Equal(got, c.want) {
			t.Errorf("%s %v: switches = %v, want %v", c.goos, c.args, got, c.want)
		}
	}
	// Started with the option, the window opens uncapped on top of the rest
	fs := flag.NewFlagSet("librecorsa", flag.ContinueOnError)
	switches := browserSwitchFlags(fs)
	if err := fs.Parse([]string{"-uncapped-fps"}); err != nil {
		t.Fatal(err)
	}
	got := chromiumArgs("windows", "http://127.0.0.1:47826/play", "/p", true, switches("windows")...)
	want := slices.Concat(appWindow, fullRate, []string{"--force_high_performance_gpu", "--start-fullscreen"}, uncapped)
	if !slices.Equal(got, want) {
		t.Errorf("chromiumArgs with -uncapped-fps = %v\nwant %v", got, want)
	}
}

func TestDefaultBrowserCommand(t *testing.T) {
	for goos, want := range map[string]string{"darwin": "open", "windows": "rundll32", "linux": "xdg-open"} {
		if name, args := defaultBrowserCommand(goos, "u"); name != want || args[len(args)-1] != "u" {
			t.Errorf("%s: %s %v", goos, name, args)
		}
	}
}

func TestBrowserProfileDir(t *testing.T) {
	root := "/home/p/.config"
	cases := map[string]string{
		"/opt/google/chrome/chrome":                                      "/home/p/.config/LibreCorsa/browser",
		"/var/lib/snapd/snap/bin/chromium":                               "/home/p/snap/chromium/common/LibreCorsa",
		"/snap/bin/chromium":                                             "/home/p/snap/chromium/common/LibreCorsa",
		"/var/lib/flatpak/exports/bin/com.google.Chrome":                 "/home/p/.var/app/com.google.Chrome/config/LibreCorsa",
		"/home/p/.local/share/flatpak/exports/bin/org.chromium.Chromium": "/home/p/.var/app/org.chromium.Chromium/config/LibreCorsa",
	}
	for browser, want := range cases {
		if got := filepath.ToSlash(browserProfileDir(browser, "/home/p", root)); got != want {
			t.Errorf("browserProfileDir(%q) = %q, want %q", browser, got, want)
		}
	}
}

func TestStartReportsAQuickFailure(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses sh")
	}
	if _, err := start("sh", "-c", "exit 3"); err == nil {
		t.Error("a program that quits with an error at once counts as started")
	}
	proc, err := start("sh", "-c", "exit 0")
	if err != nil {
		t.Errorf("a program that hands over and quits cleanly counts as failed: %v", err)
	}
	if proc != nil {
		t.Error("a program that handed over is watched")
	}
}

func TestStartWatchesABrowserThatStays(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses sh")
	}
	proc, err := start("sh", "-c", "sleep 3")
	if err != nil || proc == nil || proc.pid <= 0 {
		t.Fatalf("a program still running after the grace isn't watched: %v %v", proc, err)
	}
	select {
	case <-proc.exited:
		t.Fatal("it ended at once")
	default:
	}
	select {
	case <-proc.exited:
	case <-time.After(5 * time.Second):
		t.Fatal("its end wasn't seen")
	}
}

func TestWatchPID(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses sleep")
	}
	cmd := exec.Command("sleep", "30")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer cmd.Process.Kill()
	proc := watchPID(cmd.Process.Pid)
	if proc == nil {
		t.Fatal("a running process isn't watched")
	}
	cmd.Process.Kill()
	cmd.Wait()
	select {
	case <-proc.exited:
	case <-time.After(5 * time.Second):
		t.Fatal("its end wasn't seen")
	}
	if watchPID(cmd.Process.Pid) != nil {
		t.Error("a process that ended is watched")
	}
}
