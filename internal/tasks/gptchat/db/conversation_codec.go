package db

import (
	"encoding/binary"
	"errors"

	"github.com/klauspost/compress/zstd"
	"go.mongodb.org/mongo-driver/bson"
)

// MongoDB accepts at most 16 MiB of BSON. Keep the same bound when storing
// and decoding PostgreSQL audit records, including historical raw rows.
const maxConversationBSONBytes = 16 << 20
const conversationCompressionMinBytes = 256
const (
	conversationRawCodec int16 = iota
	conversationZstdCodec
)

type conversationPayloadCodec struct {
	encoder *zstd.Encoder
	decoder *zstd.Decoder
}

func newConversationPayloadCodec() (*conversationPayloadCodec, error) {
	encoder, e := zstd.NewWriter(nil, zstd.WithEncoderLevel(zstd.SpeedDefault), zstd.WithEncoderConcurrency(1), zstd.WithEncoderCRC(true))
	if e != nil {
		return nil, errors.New("cannot initialize conversation compression")
	}
	decoder, e := zstd.NewReader(nil, zstd.WithDecoderConcurrency(1), zstd.WithDecoderMaxMemory(maxConversationBSONBytes), zstd.WithDecoderMaxWindow(maxConversationBSONBytes), zstd.WithDecodeAllCapLimit(true))
	if e != nil {
		encoder.Close()
		return nil, errors.New("cannot initialize conversation decompression")
	}
	return &conversationPayloadCodec{encoder: encoder, decoder: decoder}, nil
}
func (c *conversationPayloadCodec) close() { c.encoder.Close(); c.decoder.Close() }

func validateConversationRaw(raw bson.Raw) error {
	if len(raw) < 5 || len(raw) > maxConversationBSONBytes || uint32(len(raw)) != binary.LittleEndian.Uint32(raw[:4]) || raw.Validate() != nil {
		return errors.New("invalid conversation BSON")
	}
	return nil
}

// A codec is selected per record, not per database: exact original bytes
// remain authoritative and small/high-entropy payloads stay raw.
func (c *conversationPayloadCodec) encode(raw bson.Raw) (payload []byte, codec int16, rawLen int32, e error) {
	if e = validateConversationRaw(raw); e != nil {
		return nil, 0, 0, e
	}
	rawLen = int32(len(raw))
	if len(raw) >= conversationCompressionMinBytes {
		compressed := c.encoder.EncodeAll(raw, nil)
		if len(compressed) < len(raw) {
			return compressed, conversationZstdCodec, rawLen, nil
		}
	}
	return raw, conversationRawCodec, rawLen, nil
}

func (c *conversationPayloadCodec) decode(payload []byte, codec int16, rawLen *int32) (bson.Raw, error) {
	if len(payload) < 5 || len(payload) > maxConversationBSONBytes {
		return nil, errors.New("invalid conversation storage payload")
	}
	var raw bson.Raw
	switch codec {
	case conversationRawCodec:
		// NULL length is allowed only for raw rows written by the original schema.
		if rawLen != nil && int64(*rawLen) != int64(len(payload)) {
			return nil, errors.New("conversation raw length mismatch")
		}
		raw = bson.Raw(payload)
	case conversationZstdCodec:
		if rawLen == nil || *rawLen < 5 || *rawLen > maxConversationBSONBytes || len(payload) >= int(*rawLen) {
			return nil, errors.New("invalid compressed conversation length")
		}
		decoded, e := c.decoder.DecodeAll(payload, make([]byte, 0, int(*rawLen)))
		if e != nil || len(decoded) != int(*rawLen) {
			return nil, errors.New("cannot decode conversation compression")
		}
		raw = bson.Raw(decoded)
	default:
		return nil, errors.New("unsupported conversation storage codec")
	}
	if e := validateConversationRaw(raw); e != nil {
		return nil, e
	}
	return raw, nil
}
