package main

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"strings"
)

// Steam's binary VDF (KeyValues), the format of userdata/<account>/config/shortcuts.vdf: a field is its type's byte,
// its key (NUL-terminated), then its value. A map's fields follow it up to an end byte. The file is the root map's
// fields and its end byte.
//
// Every field is kept as it was read, its key and value as bytes, and written back the same: a file read and written
// with nothing changed is the same file, byte for byte, whatever fields and types Steam (or another tool) put in it.
// A type this reader doesn't know has no known length, so a file holding one is refused rather than guessed at.

// The value types
const (
	vdfMap       = 0x00
	vdfString    = 0x01
	vdfInt32     = 0x02
	vdfFloat32   = 0x03
	vdfPointer   = 0x04
	vdfWide      = 0x05
	vdfColor     = 0x06
	vdfUint64    = 0x07
	vdfEnd       = 0x08
	vdfInt64     = 0x0A
	vdfEndAlt    = 0x0B
	vdfMaxDepth  = 64
	vdfMaxFields = 1_000_000
)

var errVDF = errors.New("not a binary VDF file Steam wrote")

// vdfNode is one field: its type, key and value as stored (a string's without its NUL), or a map's fields and the
// byte that ended it
type vdfNode struct {
	Type   byte
	Key    []byte
	Raw    []byte
	Fields []*vdfNode
	End    byte
}

// vdfFile is a whole file: the root's fields, the byte that ended them (none when the file just stops), and anything
// after it
type vdfFile struct {
	Fields  []*vdfNode
	End     byte
	HasEnd  bool
	Trailer []byte
}

type vdfReader struct {
	b      []byte
	pos    int
	fields int
}

func (r *vdfReader) cstring() ([]byte, error) {
	end := bytes.IndexByte(r.b[r.pos:], 0)
	if end < 0 {
		return nil, fmt.Errorf("%w: a string with no end at byte %d", errVDF, r.pos)
	}
	s := r.b[r.pos : r.pos+end]
	r.pos += end + 1
	return s, nil
}

func (r *vdfReader) fixed(n int) ([]byte, error) {
	if r.pos+n > len(r.b) {
		return nil, fmt.Errorf("%w: cut short at byte %d", errVDF, r.pos)
	}
	v := r.b[r.pos : r.pos+n]
	r.pos += n
	return v, nil
}

// fieldsUntilEnd reads fields up to an end byte (which it returns), or, at the top (depth 0), to the file's end
func (r *vdfReader) fieldsUntilEnd(depth int) (fields []*vdfNode, end byte, ended bool, err error) {
	if depth > vdfMaxDepth {
		return nil, 0, false, fmt.Errorf("%w: maps nested too deep", errVDF)
	}
	for {
		if r.pos >= len(r.b) {
			if depth == 0 {
				return fields, 0, false, nil
			}
			return nil, 0, false, fmt.Errorf("%w: a map with no end", errVDF)
		}
		t := r.b[r.pos]
		r.pos++
		if t == vdfEnd || t == vdfEndAlt {
			return fields, t, true, nil
		}
		r.fields++
		if r.fields > vdfMaxFields {
			return nil, 0, false, fmt.Errorf("%w: too many fields", errVDF)
		}
		key, err := r.cstring()
		if err != nil {
			return nil, 0, false, err
		}
		n := &vdfNode{Type: t, Key: key}
		switch t {
		case vdfMap:
			n.Fields, n.End, _, err = r.fieldsUntilEnd(depth + 1)
		case vdfString:
			n.Raw, err = r.cstring()
		case vdfInt32, vdfFloat32, vdfPointer, vdfColor:
			n.Raw, err = r.fixed(4)
		case vdfUint64, vdfInt64:
			n.Raw, err = r.fixed(8)
		case vdfWide:
			// UTF-16LE up to a NUL code unit, which is kept with it
			start := r.pos
			for {
				var unit []byte
				if unit, err = r.fixed(2); err != nil || (unit[0] == 0 && unit[1] == 0) {
					break
				}
			}
			if err == nil {
				n.Raw = r.b[start:r.pos]
			}
		default:
			return nil, 0, false, fmt.Errorf("%w: a field of type %#x, which this reader doesn't know", errVDF, t)
		}
		if err != nil {
			return nil, 0, false, err
		}
		fields = append(fields, n)
	}
}

// parseVDF reads a binary VDF file
func parseVDF(b []byte) (*vdfFile, error) {
	r := &vdfReader{b: b}
	fields, end, ended, err := r.fieldsUntilEnd(0)
	if err != nil {
		return nil, err
	}
	return &vdfFile{Fields: fields, End: end, HasEnd: ended, Trailer: b[r.pos:]}, nil
}

// bytes is the file as it is to be written
func (f *vdfFile) bytes() []byte {
	var out bytes.Buffer
	writeVDFFields(&out, f.Fields)
	if f.HasEnd {
		out.WriteByte(f.End)
	}
	out.Write(f.Trailer)
	return out.Bytes()
}

func writeVDFFields(out *bytes.Buffer, fields []*vdfNode) {
	for _, n := range fields {
		out.WriteByte(n.Type)
		out.Write(n.Key)
		out.WriteByte(0)
		switch n.Type {
		case vdfMap:
			writeVDFFields(out, n.Fields)
			end := n.End
			if end == 0 {
				end = vdfEnd
			}
			out.WriteByte(end)
		case vdfString:
			out.Write(n.Raw)
			out.WriteByte(0)
		default:
			out.Write(n.Raw)
		}
	}
}

// field is the first of fields whose key is key, matched without regard to case (older files say "appname", "exe")
func field(fields []*vdfNode, key string) *vdfNode {
	for _, n := range fields {
		if strings.EqualFold(string(n.Key), key) {
			return n
		}
	}
	return nil
}

// str is a string field's value ("" for any other type)
func (n *vdfNode) str() string {
	if n == nil || n.Type != vdfString {
		return ""
	}
	return string(n.Raw)
}

// u32 is a 32-bit field's value
func (n *vdfNode) u32() (uint32, bool) {
	if n == nil || len(n.Raw) != 4 || (n.Type != vdfInt32 && n.Type != vdfColor && n.Type != vdfPointer) {
		return 0, false
	}
	return binary.LittleEndian.Uint32(n.Raw), true
}

// stringField and int32Field are new fields
func stringField(key, value string) *vdfNode {
	return &vdfNode{Type: vdfString, Key: []byte(key), Raw: []byte(value)}
}

func int32Field(key string, value uint32) *vdfNode {
	return &vdfNode{Type: vdfInt32, Key: []byte(key), Raw: binary.LittleEndian.AppendUint32(nil, value)}
}

// setString sets fields[key] to a string, in place when it is there (as a string), else appended
func setString(fields []*vdfNode, key, value string) []*vdfNode {
	if n := field(fields, key); n != nil && n.Type == vdfString {
		n.Raw = []byte(value)
		return fields
	}
	return replaceOrAppend(fields, stringField(key, value))
}

// setInt32 sets fields[key] to a 32-bit integer, in place when it is there (as one), else appended
func setInt32(fields []*vdfNode, key string, value uint32) []*vdfNode {
	if n := field(fields, key); n != nil && n.Type == vdfInt32 {
		n.Raw = binary.LittleEndian.AppendUint32(nil, value)
		return fields
	}
	return replaceOrAppend(fields, int32Field(key, value))
}

// replaceOrAppend puts n where a field of its key (of another type) is, keeping that one's spelling, else at the end
func replaceOrAppend(fields []*vdfNode, n *vdfNode) []*vdfNode {
	for i, old := range fields {
		if strings.EqualFold(string(old.Key), string(n.Key)) {
			n.Key = old.Key
			fields[i] = n
			return fields
		}
	}
	return append(fields, n)
}
