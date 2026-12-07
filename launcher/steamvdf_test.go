package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"testing"
)

// vdfBytes builds a binary VDF by hand, apart from the code under test
type vdfBytes struct{ bytes.Buffer }

func (v *vdfBytes) key(t byte, k string) *vdfBytes {
	v.WriteByte(t)
	v.WriteString(k)
	v.WriteByte(0)
	return v
}
func (v *vdfBytes) str(k, s string) *vdfBytes {
	v.key(0x01, k)
	v.WriteString(s)
	v.WriteByte(0)
	return v
}
func (v *vdfBytes) i32(k string, n uint32) *vdfBytes {
	v.key(0x02, k)
	binary.Write(v, binary.LittleEndian, n)
	return v
}
func (v *vdfBytes) open(k string) *vdfBytes { return v.key(0x00, k) }
func (v *vdfBytes) end() *vdfBytes {
	v.WriteByte(0x08)
	return v
}

// steamEntry is an entry as Steam writes one, in its order
func steamEntry(v *vdfBytes, key string, appid uint32, name, exe, dir string) {
	v.open(key).
		i32("appid", appid).str("AppName", name).str("Exe", exe).str("StartDir", dir).str("icon", "").
		str("ShortcutPath", "").str("LaunchOptions", "--fast").i32("IsHidden", 0).i32("AllowDesktopConfig", 1).
		i32("AllowOverlay", 1).i32("OpenVR", 0).i32("Devkit", 0).str("DevkitGameID", "").i32("DevkitOverrideAppID", 0).
		i32("LastPlayTime", 1732000000).str("FlatpakAppID", "")
	v.open("tags").str("0", "favorite").str("1", "Racing").end()
	v.end()
}

// shortcutsFixture is a shortcuts.vdf with several entries: two as Steam writes them, one as an older tool wrote it
// (lower-case keys, fewer fields, no tags), one with fields of every other type this reader knows (a float, a 64-bit
// number, a pointer, a colour, a wide string, a map inside the tags), and a key that isn't ASCII
func shortcutsFixture() []byte {
	v := &vdfBytes{}
	v.open("shortcuts")
	steamEntry(v, "0", 0x8A11C0DE, "Discord", `"/usr/share/discord/Discord"`, `"/usr/share/discord/"`)
	v.open("1").i32("appid", 0xF00DBEEF).str("appname", "Old Tool Game").str("exe", `"C:\Games\Old\old.exe"`).
		str("StartDir", `C:\Games\Old`).str("LaunchOptions", "").end()
	steamEntry(v, "2", 0x9ABCDEF0, "Spore", `"E:\Games\Sporebin\SporeApp.exe"`, `"E:\Games\Sporebin\"`)
	v.open("3").i32("appid", 0x81234567).str("AppName", "Odd Ünïcode ゲーム").str("Exe", `"/opt/odd"`)
	v.key(0x03, "float")
	binary.Write(v, binary.LittleEndian, float32(1.5))
	v.key(0x07, "u64")
	binary.Write(v, binary.LittleEndian, uint64(0x0123456789ABCDEF))
	v.key(0x0A, "i64")
	binary.Write(v, binary.LittleEndian, int64(-2))
	v.key(0x04, "ptr")
	binary.Write(v, binary.LittleEndian, uint32(7))
	v.key(0x06, "colour")
	v.Write([]byte{1, 2, 3, 4})
	v.key(0x05, "wide")
	v.Write([]byte{'h', 0, 'i', 0, 0, 0})
	v.open("tags").open("nested").str("deep", "value").end().end()
	v.str("ключ", "значение")
	v.end()
	v.end() // shortcuts
	v.end() // the file
	return v.Bytes()
}

func TestVDFRoundTrip(t *testing.T) {
	b := shortcutsFixture()
	f, err := parseVDF(b)
	if err != nil {
		t.Fatal(err)
	}
	if got := f.bytes(); !bytes.Equal(got, b) {
		t.Fatalf("written back differs:\n% x\n% x", got, b)
	}
	sc := field(f.Fields, "shortcuts")
	if sc == nil || len(sc.Fields) != 4 {
		t.Fatalf("shortcuts: %+v", sc)
	}
	// Keys matched without regard to case
	if got := field(sc.Fields[1].Fields, "AppName").str(); got != "Old Tool Game" {
		t.Errorf("an older tool's appname: %q", got)
	}
	if id, ok := field(sc.Fields[0].Fields, "appid").u32(); !ok || id != 0x8A11C0DE {
		t.Errorf("appid %#x %v", id, ok)
	}
	// A file with something after its end keeps it; one that just stops is written so
	for _, odd := range [][]byte{append(append([]byte{}, b...), 0xAA, 0xBB), b[:len(b)-1], {}} {
		f, err := parseVDF(odd)
		if err != nil {
			t.Errorf("% x: %v", odd[max(0, len(odd)-4):], err)
			continue
		}
		if got := f.bytes(); !bytes.Equal(got, odd) {
			t.Errorf("written back differs from % x", odd[max(0, len(odd)-4):])
		}
	}
}

func TestVDFRefusesWhatItCantRead(t *testing.T) {
	b := shortcutsFixture()
	cases := map[string][]byte{
		"cut in a string":  b[:30],
		"cut in a number":  b[:len("\x00shortcuts\x00\x000\x00\x02appid\x00")+2],
		"a map not closed": b[:len(b)-2],
		"an unknown type":  append([]byte{0x00, 's', 0, 0x09, 'k', 0, 1, 2, 3, 4}, 0x08, 0x08),
	}
	deep := &vdfBytes{}
	for range vdfMaxDepth + 2 {
		deep.open("m")
	}
	cases["nested too deep"] = deep.Bytes()
	for name, c := range cases {
		if _, err := parseVDF(c); !errors.Is(err, errVDF) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func TestVDFSetFields(t *testing.T) {
	f, _ := parseVDF(shortcutsFixture())
	entry := field(f.Fields, "shortcuts").Fields[1]
	// In place, keeping the key's spelling and its position
	entry.Fields = setString(entry.Fields, "AppName", "Renamed")
	if entry.Fields[1].str() != "Renamed" || string(entry.Fields[1].Key) != "appname" {
		t.Errorf("setString in place: %q %q", entry.Fields[1].Key, entry.Fields[1].Raw)
	}
	// Missing: appended
	n := len(entry.Fields)
	entry.Fields = setString(entry.Fields, "icon", "/x.png")
	if len(entry.Fields) != n+1 || entry.Fields[n].str() != "/x.png" {
		t.Error("setString didn't append a missing field")
	}
	entry.Fields = setInt32(entry.Fields, "appid", 7)
	if id, _ := field(entry.Fields, "appid").u32(); id != 7 {
		t.Errorf("setInt32: %d", id)
	}
	// A field of another type is replaced where it is
	entry.Fields = setInt32(entry.Fields, "StartDir", 3)
	if sd := field(entry.Fields, "StartDir"); sd.Type != vdfInt32 || entry.Fields[3] != sd {
		t.Error("setInt32 over a string")
	}
}
