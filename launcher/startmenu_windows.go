//go:build windows

package main

import (
	"syscall"
	"unsafe"
)

// kernel32 is proc_windows.go's
var (
	procGetDriveTypeW         = kernel32.NewProc("GetDriveTypeW")
	procGetVolumeInformationW = kernel32.NewProc("GetVolumeInformationW")
)

// folderIDPrograms is FOLDERID_Programs ({A77F5D77-2E2B-44C3-A6A2-ABA601054A51}, KnownFolders.h): the player's own
// Start menu Programs folder, %AppData%\Microsoft\Windows\Start Menu\Programs
var folderIDPrograms = syscall.GUID{
	Data1: 0xA77F5D77, Data2: 0x2E2B, Data3: 0x44C3,
	Data4: [8]byte{0xA6, 0xA2, 0xAB, 0xA6, 0x01, 0x05, 0x4A, 0x51},
}

// startMenuProgramsDir is the player's Start menu Programs folder, wherever it was redirected
func startMenuProgramsDir() (string, error) {
	return knownFolder(&folderIDPrograms)
}

// volumeOf is the drive p is on, as a shortcut's VolumeID names it: its type, serial number and label. What can't be
// read is left zero (a local disk, no serial, no label), which the shell takes too.
func volumeOf(p string) volumeInfo {
	v := volumeInfo{DriveType: driveFixed}
	if !isDrivePath(p) {
		return v
	}
	root, err := syscall.UTF16PtrFromString(p[:3])
	if err != nil {
		return v
	}
	if procGetDriveTypeW.Find() == nil {
		// DRIVE_UNKNOWN (0) and DRIVE_NO_ROOT_DIR (1) say nothing: kept as a local disk
		if t, _, _ := procGetDriveTypeW.Call(uintptr(unsafe.Pointer(root))); t > 1 {
			v.DriveType = uint32(t)
		}
	}
	if procGetVolumeInformationW.Find() == nil {
		var label [261]uint16
		var serial uint32
		ok, _, _ := procGetVolumeInformationW.Call(uintptr(unsafe.Pointer(root)), uintptr(unsafe.Pointer(&label[0])), uintptr(len(label)),
			uintptr(unsafe.Pointer(&serial)), 0, 0, 0, 0)
		if ok != 0 {
			v.Serial = serial
			v.Label = syscall.UTF16ToString(label[:])
		}
	}
	return v
}
