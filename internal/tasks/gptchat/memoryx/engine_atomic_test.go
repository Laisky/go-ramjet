package memoryx

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/Laisky/errors/v2"
	"github.com/Laisky/go-utils/v7/agents/files"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/go-ramjet/internal/tasks/gptchat/config"
)

// atomicMemoryCaller records the app's snapshot and commit protocol and does
// not implement legacy writes. It supports definite snapshot errors and an
// optional ambiguous commit failure.
type atomicMemoryCaller struct {
	tools       []string
	commits     [][]byte
	snapshotErr error
	commitErr   error
}

// CallTool returns synthetic native FileIO results without making a network request.
func (c *atomicMemoryCaller) CallTool(_ context.Context, name string, args any, out any) error {
	c.tools = append(c.tools, name)
	switch name {
	case "file_snapshot_atomic":
		if c.snapshotErr != nil {
			return errors.WithStack(c.snapshotErr)
		}
		return errors.WithStack(json.Unmarshal([]byte(`{"revision":"native-fixture-revision","files":[]}`), out))
	case "file_commit_atomic":
		wire, err := json.Marshal(args)
		if err != nil {
			return errors.Wrap(err, "capture native FileIO commit")
		}
		c.commits = append(c.commits, wire)
		if c.commitErr != nil {
			return errors.WithStack(c.commitErr)
		}
		return errors.WithStack(json.Unmarshal([]byte(`{"committed":true}`), out))
	default:
		return errors.Errorf("did not expect a legacy FileIO call: %s", name)
	}
}

// TestMemoryUsesNativeFileIOOnlyWhenAvailable proves normal turns use one
// atomic commit, and a scope or ambiguous commit failure never switches to
// the legacy per-file write path.
func TestMemoryUsesNativeFileIOOnlyWhenAvailable(t *testing.T) {
	user := &config.UserConfig{UserName: "free", OpenaiToken: "synthetic-native-fixture", IsFree: true}
	t.Run("native", func(t *testing.T) {
		caller := &atomicMemoryCaller{}
		require.NoError(t, runMemoryTurn(t, user, caller))
		require.Equal(t, []string{"file_snapshot_atomic", "file_commit_atomic"}, caller.tools)
		require.Len(t, caller.commits, 1)
		var body struct {
			RequestID  string            `json:"request_id"`
			Revision   string            `json:"revision"`
			Operations []json.RawMessage `json:"operations"`
		}
		require.NoError(t, json.Unmarshal(caller.commits[0], &body))
		require.NotEmpty(t, body.RequestID)
		require.Equal(t, "native-fixture-revision", body.Revision)
		require.NotEmpty(t, body.Operations)
	})
	t.Run("ordinary not found is not unsupported", func(t *testing.T) {
		caller := &atomicMemoryCaller{snapshotErr: &files.ToolError{Code: files.ErrorCodeNotFound, Message: "scope missing"}}
		require.ErrorContains(t, runMemoryTurn(t, user, caller), "scope missing")
		require.Equal(t, []string{"file_snapshot_atomic"}, caller.tools)
	})
	t.Run("ambiguous commit does not fall back", func(t *testing.T) {
		caller := &atomicMemoryCaller{commitErr: errors.New("synthetic absent commit acknowledgement")}
		require.ErrorIs(t, runMemoryTurn(t, user, caller), files.ErrOutcomeUnknown)
		require.NotEmpty(t, caller.commits)
		require.Equal(t, "file_snapshot_atomic", caller.tools[0])
		for i, name := range caller.tools[1:] {
			require.Equal(t, "file_commit_atomic", name)
			require.Equal(t, caller.commits[0], caller.commits[i])
		}
	})
}
