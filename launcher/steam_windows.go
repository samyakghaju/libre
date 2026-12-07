//go:build windows

package main

import (
	"errors"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

// steamRegistryPath is Steam's folder as its installer left it in the registry, HKCU\Software\Valve\Steam
// SteamPath (written with forward slashes, as "c:/program files (x86)/steam"); "" when it isn't there
func steamRegistryPath() string {
	key, err := syscall.UTF16PtrFromString(`Software\Valve\Steam`)
	if err != nil {
		return ""
	}
	var h syscall.Handle
	if syscall.RegOpenKeyEx(syscall.HKEY_CURRENT_USER, key, 0, syscall.KEY_READ, &h) != nil {
		return ""
	}
	defer syscall.RegCloseKey(h)
	name, _ := syscall.UTF16PtrFromString("SteamPath")
	var typ, size uint32
	if syscall.RegQueryValueEx(h, name, nil, &typ, nil, &size) != nil || (typ != syscall.REG_SZ && typ != syscall.REG_EXPAND_SZ) || size < 2 || size > 64<<10 {
		return ""
	}
	buf := make([]uint16, size/2+1)
	if syscall.RegQueryValueEx(h, name, nil, &typ, (*byte)(unsafe.Pointer(&buf[0])), &size) != nil {
		return ""
	}
	p := syscall.UTF16ToString(buf)
	if p == "" {
		return ""
	}
	// Clean also turns its slashes into backslashes
	return filepath.Clean(p)
}

// steamRunning reports whether steam.exe runs, from a snapshot of the processes
func steamRunning() (bool, error) {
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return false, err
	}
	defer syscall.CloseHandle(snap)
	var e syscall.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	for err = syscall.Process32First(snap, &e); err == nil; err = syscall.Process32Next(snap, &e) {
		if strings.EqualFold(syscall.UTF16ToString(e.ExeFile[:]), "steam.exe") {
			return true, nil
		}
	}
	if errors.Is(err, syscall.ERROR_NO_MORE_FILES) {
		return false, nil
	}
	return false, err
}
