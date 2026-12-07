package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"strings"
	"unicode/utf16"
)

// A Windows shortcut (.lnk), written and read as [MS-SHLLINK] lays it out, with no COM: the header, a LinkInfo that
// names the target by its path on a local drive (LocalBasePath, in ANSI and in Unicode), and the description, working
// folder and icon as Unicode StringData. No LinkTargetIDList: the shell builds one from the LinkInfo when it opens
// the shortcut, as it does for any shortcut whose target moved. Written here so it can be tested on any system; only
// startmenu_windows.go puts one anywhere.

// LinkFlags ([MS-SHLLINK] 2.1.1)
const (
	linkHasLinkTargetIDList = 1 << 0
	linkHasLinkInfo         = 1 << 1
	linkHasName             = 1 << 2
	linkHasRelativePath     = 1 << 3
	linkHasWorkingDir       = 1 << 4
	linkHasArguments        = 1 << 5
	linkHasIconLocation     = 1 << 6
	linkIsUnicode           = 1 << 7
)

const (
	// shellLinkHeaderSize is the header's fixed size
	shellLinkHeaderSize = 0x4C
	// linkInfoHeaderSize is a LinkInfo header with the Unicode path offsets, linkInfoHeaderSizeANSI one without
	linkInfoHeaderSize     = 0x24
	linkInfoHeaderSizeANSI = 0x1C
	// linkInfoVolumeIDAndLocalBasePath: the LinkInfo has a VolumeID and a LocalBasePath
	linkInfoVolumeIDAndLocalBasePath = 1
	// fileAttributeArchive is the target's attributes as Explorer writes them for a program
	fileAttributeArchive = 0x20
	// swShowNormal opens the target's window as it is
	swShowNormal = 1
	// driveFixed is DRIVE_FIXED, a local disk
	driveFixed = 3
	// maxLinkString bounds a StringData string (its length is a 16-bit count)
	maxLinkString = 0x7FFF
)

// shellLinkCLSID is the header's LinkCLSID, 00021401-0000-0000-C000-000000000046, as it is stored
var shellLinkCLSID = [16]byte{0x01, 0x14, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46}

// shellLink is a shortcut to a program on a local drive
type shellLink struct {
	// Target is the program, an absolute path on a drive letter (C:\…\LibreCorsa.exe)
	Target string
	// WorkingDir is the folder it starts in
	WorkingDir string
	// IconLocation is the file its icon is in (the program itself), and IconIndex which of its icons
	IconLocation string
	IconIndex    int32
	// Description is the shortcut's comment, shown as its tooltip
	Description string
	// The drive the target is on, as the VolumeID names it: its type, serial number and label
	Volume volumeInfo
}

// volumeInfo is what a LinkInfo's VolumeID says of the drive the target is on
type volumeInfo struct {
	DriveType uint32
	Serial    uint32
	Label     string
}

// isDrivePath reports whether p is an absolute path on a drive letter (`C:\…`), what a LocalBasePath holds
func isDrivePath(p string) bool {
	return len(p) >= 3 && p[1] == ':' && p[2] == '\\' && (p[0]|0x20 >= 'a' && p[0]|0x20 <= 'z')
}

// marshal is the shortcut as a .lnk file holds it
func (l shellLink) marshal() ([]byte, error) {
	if !isDrivePath(l.Target) {
		return nil, fmt.Errorf("a shortcut's target must be a path on a drive letter, not %q", l.Target)
	}
	if strings.ContainsRune(l.Target, 0) {
		return nil, errors.New("a shortcut's target can't hold a NUL")
	}
	flags := uint32(linkHasLinkInfo | linkIsUnicode)
	var strs bytes.Buffer
	// StringData, in the order the format sets: NAME_STRING, RELATIVE_PATH, WORKING_DIR, COMMAND_LINE_ARGUMENTS,
	// ICON_LOCATION (no relative path nor arguments here)
	for _, s := range []struct {
		flag  uint32
		value string
	}{
		{linkHasName, l.Description},
		{linkHasWorkingDir, l.WorkingDir},
		{linkHasIconLocation, l.IconLocation},
	} {
		if s.value == "" {
			continue
		}
		units := utf16.Encode([]rune(s.value))
		if len(units) > maxLinkString {
			return nil, fmt.Errorf("%q is too long for a shortcut", s.value)
		}
		flags |= s.flag
		binary.Write(&strs, binary.LittleEndian, uint16(len(units)))
		binary.Write(&strs, binary.LittleEndian, units)
	}

	var out bytes.Buffer
	le := func(v any) { binary.Write(&out, binary.LittleEndian, v) }
	// ShellLinkHeader
	le(uint32(shellLinkHeaderSize))
	out.Write(shellLinkCLSID[:])
	le(flags)
	le(uint32(fileAttributeArchive))
	// CreationTime, AccessTime, WriteTime and FileSize unknown (zero): the shell reads the file itself
	out.Write(make([]byte, 8*3+4))
	le(l.IconIndex)
	le(uint32(swShowNormal))
	// HotKey, Reserved1, Reserved2, Reserved3
	out.Write(make([]byte, 2+2+4+4))

	out.Write(l.linkInfo())
	out.Write(strs.Bytes())
	// ExtraData: only the TerminalBlock
	le(uint32(0))
	return out.Bytes(), nil
}

// linkInfo is the LinkInfo structure: the VolumeID, then the LocalBasePath and an empty CommonPathSuffix in the
// system's code page, and, as Windows writes it, in Unicode too when the path isn't ASCII (the shell then reads that
// one; the code page's copy has '?' for what isn't ASCII)
func (l shellLink) linkInfo() []byte {
	label := append(ansi(l.Volume.Label), 0)
	driveType := l.Volume.DriveType
	if driveType == 0 {
		driveType = driveFixed
	}
	var vol bytes.Buffer
	binary.Write(&vol, binary.LittleEndian, uint32(16+len(label)))
	binary.Write(&vol, binary.LittleEndian, driveType)
	binary.Write(&vol, binary.LittleEndian, l.Volume.Serial)
	// VolumeLabelOffset: the label follows the VolumeID's 16 bytes
	binary.Write(&vol, binary.LittleEndian, uint32(16))
	vol.Write(label)

	basePath := append(ansi(l.Target), 0)
	suffix := []byte{0}
	unicode := string(ansi(l.Target)) != l.Target
	headerSize := uint32(linkInfoHeaderSizeANSI)
	var basePathW, suffixW []uint16
	if unicode {
		headerSize = linkInfoHeaderSize
		basePathW = append(utf16.Encode([]rune(l.Target)), 0)
		suffixW = []uint16{0}
	}

	volumeOffset := headerSize
	baseOffset := volumeOffset + uint32(vol.Len())
	suffixOffset := baseOffset + uint32(len(basePath))
	baseOffsetW := suffixOffset + uint32(len(suffix))
	suffixOffsetW := baseOffsetW + uint32(2*len(basePathW))
	size := suffixOffsetW + uint32(2*len(suffixW))

	var info bytes.Buffer
	le := func(v any) { binary.Write(&info, binary.LittleEndian, v) }
	le(size)
	le(headerSize)
	le(uint32(linkInfoVolumeIDAndLocalBasePath))
	le(volumeOffset)
	le(baseOffset)
	// CommonNetworkRelativeLinkOffset: none, the target is on a local drive
	le(uint32(0))
	le(suffixOffset)
	if unicode {
		le(baseOffsetW)
		le(suffixOffsetW)
	}
	info.Write(vol.Bytes())
	info.Write(basePath)
	info.Write(suffix)
	if unicode {
		le(basePathW)
		le(suffixW)
	}
	return info.Bytes()
}

// ansi is s in a single-byte code page as far as it is ASCII, '?' for anything else (the Unicode copy is exact)
func ansi(s string) []byte {
	b := make([]byte, 0, len(s))
	for _, r := range s {
		if r > 0 && r < 0x80 {
			b = append(b, byte(r))
		} else {
			b = append(b, '?')
		}
	}
	return b
}

// parsedLink is what a .lnk says, as far as the launcher needs it
type parsedLink struct {
	Flags                 uint32
	FileAttributes        uint32
	ShowCommand           uint32
	IconIndex             int32
	HasIDList             bool
	Target                string
	TargetANSI            string
	Volume                volumeInfo
	Description           string
	RelativePath          string
	WorkingDir            string
	Arguments             string
	IconLocation          string
	LinkInfoHeaderSize    uint32
	LinkInfoFlags         uint32
	ExtraDataTerminatedOK bool
}

var errBadLink = errors.New("not a shortcut file")

// parseShellLink reads a .lnk: its header, its LinkInfo's path (Unicode when it has one) and its StringData. A
// shortcut the shell wrote (with a LinkTargetIDList, a network path, extra data) is read as far as these go.
func parseShellLink(b []byte) (*parsedLink, error) {
	if len(b) < shellLinkHeaderSize || binary.LittleEndian.Uint32(b) != shellLinkHeaderSize || !bytes.Equal(b[4:20], shellLinkCLSID[:]) {
		return nil, errBadLink
	}
	p := &parsedLink{
		Flags:          binary.LittleEndian.Uint32(b[20:]),
		FileAttributes: binary.LittleEndian.Uint32(b[24:]),
		IconIndex:      int32(binary.LittleEndian.Uint32(b[56:])),
		ShowCommand:    binary.LittleEndian.Uint32(b[60:]),
	}
	pos := shellLinkHeaderSize
	if p.Flags&linkHasLinkTargetIDList != 0 {
		if pos+2 > len(b) {
			return nil, errBadLink
		}
		p.HasIDList = true
		pos += 2 + int(binary.LittleEndian.Uint16(b[pos:]))
	}
	if p.Flags&linkHasLinkInfo != 0 {
		if pos+4 > len(b) {
			return nil, errBadLink
		}
		size := int(binary.LittleEndian.Uint32(b[pos:]))
		if size < 0x1C || pos+size > len(b) {
			return nil, errBadLink
		}
		if err := p.readLinkInfo(b[pos : pos+size]); err != nil {
			return nil, err
		}
		pos += size
	}
	for _, s := range []struct {
		flag uint32
		into *string
	}{
		{linkHasName, &p.Description},
		{linkHasRelativePath, &p.RelativePath},
		{linkHasWorkingDir, &p.WorkingDir},
		{linkHasArguments, &p.Arguments},
		{linkHasIconLocation, &p.IconLocation},
	} {
		if p.Flags&s.flag == 0 {
			continue
		}
		if pos+2 > len(b) {
			return nil, errBadLink
		}
		n := int(binary.LittleEndian.Uint16(b[pos:]))
		pos += 2
		if p.Flags&linkIsUnicode != 0 {
			if pos+2*n > len(b) {
				return nil, errBadLink
			}
			*s.into = utf16String(b[pos : pos+2*n])
			pos += 2 * n
		} else {
			if pos+n > len(b) {
				return nil, errBadLink
			}
			*s.into = string(b[pos : pos+n])
			pos += n
		}
	}
	// ExtraData: blocks of a size of 4 or more, up to a TerminalBlock (a size under 4)
	for pos+4 <= len(b) {
		size := int(binary.LittleEndian.Uint32(b[pos:]))
		if size < 4 {
			p.ExtraDataTerminatedOK = true
			break
		}
		pos += size
	}
	return p, nil
}

func (p *parsedLink) readLinkInfo(info []byte) error {
	u32 := func(at int) (uint32, bool) {
		if at < 0 || at+4 > len(info) {
			return 0, false
		}
		return binary.LittleEndian.Uint32(info[at:]), true
	}
	p.LinkInfoHeaderSize, _ = u32(4)
	p.LinkInfoFlags, _ = u32(8)
	if p.LinkInfoFlags&linkInfoVolumeIDAndLocalBasePath == 0 {
		// A network path only: not one the launcher writes
		return nil
	}
	volOffset, ok1 := u32(12)
	baseOffset, ok2 := u32(16)
	suffixOffset, ok3 := u32(24)
	if !ok1 || !ok2 || !ok3 {
		return errBadLink
	}
	if v := int(volOffset); v+16 <= len(info) {
		p.Volume.DriveType, _ = u32(v + 4)
		p.Volume.Serial, _ = u32(v + 8)
		if labelOffset, _ := u32(v + 12); labelOffset != 0x14 {
			p.Volume.Label = cString(info, v+int(labelOffset))
		}
	}
	p.TargetANSI = cString(info, int(baseOffset)) + cString(info, int(suffixOffset))
	p.Target = p.TargetANSI
	if p.LinkInfoHeaderSize >= linkInfoHeaderSize {
		baseW, _ := u32(28)
		suffixW, _ := u32(32)
		if baseW != 0 {
			p.Target = utf16CString(info, int(baseW)) + utf16CString(info, int(suffixW))
		}
	}
	return nil
}

// cString is the NUL-terminated string at b[at:] ("" outside b)
func cString(b []byte, at int) string {
	if at <= 0 || at >= len(b) {
		return ""
	}
	end := bytes.IndexByte(b[at:], 0)
	if end < 0 {
		return string(b[at:])
	}
	return string(b[at : at+end])
}

// utf16CString is the NUL-terminated UTF-16LE string at b[at:] ("" outside b)
func utf16CString(b []byte, at int) string {
	if at <= 0 || at >= len(b) {
		return ""
	}
	end := at
	for end+1 < len(b) && (b[end] != 0 || b[end+1] != 0) {
		end += 2
	}
	return utf16String(b[at:end])
}

// utf16String decodes UTF-16LE bytes
func utf16String(b []byte) string {
	units := make([]uint16, len(b)/2)
	for i := range units {
		units[i] = binary.LittleEndian.Uint16(b[2*i:])
	}
	return string(utf16.Decode(units))
}
