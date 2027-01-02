package db

import (
	"bytes"
	"errors"
	"math/rand"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"
	"go.mongodb.org/mongo-driver/bson"
	"go.mongodb.org/mongo-driver/bson/primitive"
)

var errCodecParity = errors.New("synthetic codec parity mismatch")

func TestConversationPayloadCodec(t *testing.T) {
	c, e := newConversationPayloadCodec()
	require.NoError(t, e)
	t.Cleanup(c.close)
	id := primitive.NewObjectID()
	mk := func(value any) bson.Raw {
		raw, e := bson.Marshal(bson.D{{Key: "_id", Value: id}, {Key: "synthetic", Value: value}, {Key: "null", Value: nil}})
		require.NoError(t, e)
		return raw
	}
	entropy := make([]byte, 8192)
	_, e = rand.New(rand.NewSource(17)).Read(entropy)
	require.NoError(t, e)
	cases := []struct {
		name string
		raw  bson.Raw
		want int16
	}{{"small", mk("neutral"), conversationRawCodec}, {"repeated", mk(strings.Repeat("synthetic original BSON, exact byte parity. ", 180)), conversationZstdCodec}, {"entropy", mk(primitive.Binary{Subtype: 0, Data: entropy}), conversationRawCodec}}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			payload, mode, n, e := c.encode(tc.raw)
			require.NoError(t, e)
			require.Equal(t, tc.want, mode)
			require.Equal(t, int32(len(tc.raw)), n)
			got, e := c.decode(payload, mode, &n)
			require.NoError(t, e)
			require.Equal(t, tc.raw, got)
			if mode == conversationRawCodec {
				require.Equal(t, []byte(tc.raw), payload)
				got, e = c.decode(payload, mode, nil)
				require.NoError(t, e)
				require.Equal(t, tc.raw, got)
			} else {
				require.Less(t, len(payload), len(tc.raw))
				_, e = c.decode(payload, mode, nil)
				require.Error(t, e)
				wrong := n - 1
				_, e = c.decode(payload, mode, &wrong)
				require.Error(t, e)
				corrupt := bytes.Clone(payload)
				corrupt[len(corrupt)-1] ^= 0xff
				_, e = c.decode(corrupt, mode, &n)
				require.Error(t, e)
				_, e = c.decode(payload[:len(payload)-1], mode, &n)
				require.Error(t, e)
			}
		})
	}
	raw := cases[1].raw
	encoded, mode, n, e := c.encode(raw)
	require.NoError(t, e)
	_, e = c.decode(encoded, 99, &n)
	require.ErrorContains(t, e, "unsupported")
	badRawLen := int32(len(cases[0].raw) - 1)
	_, e = c.decode(cases[0].raw, conversationRawCodec, &badRawLen)
	require.Error(t, e)
	// A frame that expands beyond the declared length must not allocate its
	// claimed output, even when the declared size is otherwise valid.
	bomb := c.encoder.EncodeAll(bytes.Repeat([]byte{1}, 1<<20), nil)
	small := int32(4096)
	require.Less(t, len(bomb), int(small))
	_, e = c.decode(bomb, conversationZstdCodec, &small)
	require.Error(t, e)
	tooLarge := int32(maxConversationBSONBytes + 1)
	_, e = c.decode(encoded, mode, &tooLarge)
	require.Error(t, e)
	_, _, _, e = c.encode(append(bytes.Clone(raw), 0))
	require.Error(t, e)
	_, e = c.decode(append(bytes.Clone(cases[0].raw), 0), conversationRawCodec, nil)
	require.Error(t, e)
	oversized := bson.Raw(make([]byte, maxConversationBSONBytes+1))
	_, _, _, e = c.encode(oversized)
	require.Error(t, e)
	// Shared encoder/decoder supports concurrent writes without altering BSON.
	var wg sync.WaitGroup
	errs := make(chan error, 16)
	for range 16 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			p, k, l, e := c.encode(raw)
			if e == nil {
				var got bson.Raw
				got, e = c.decode(p, k, &l)
				if e == nil && !bytes.Equal(got, raw) {
					e = errCodecParity
				}
			}
			errs <- e
		}()
	}
	wg.Wait()
	close(errs)
	for e := range errs {
		require.NoError(t, e)
	}
}
