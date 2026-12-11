package main

import (
	"bufio"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"sync"

	"github.com/PopinjayJohn/demitable/internal/session"
	"github.com/PopinjayJohn/demitable/internal/vault"
)

type wsConn struct {
	conn   net.Conn
	mu     sync.Mutex
	prin   vault.Principal
	tokenK string
}

func (c *wsConn) writeJSON(v any) {
	b, err := json.Marshal(v)
	if err != nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	_ = writeWSFrame(c.conn, 0x1, b)
}

var globalHub *wsHub

type wsHub struct {
	mu    sync.Mutex
	conns []*wsConn
	vault *vault.Vault
}

func (h *wsHub) add(c *wsConn) {
	h.mu.Lock()
	defer h.mu.Unlock()
	h.conns = append(h.conns, c)
}

func (h *wsHub) remove(c *wsConn) {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := h.conns[:0]
	for _, x := range h.conns {
		if x != c {
			out = append(out, x)
		}
	}
	h.conns = out
}

// eventUID extracts a note uid from a broadcast payload, if the event is
// note-scoped. Both "uid" and "note_uid" are recognised.
func eventUID(v any) string {
	m, ok := v.(map[string]any)
	if !ok {
		return ""
	}
	data, ok := m["data"].(map[string]any)
	if !ok {
		return ""
	}
	if u, ok := data["uid"].(string); ok && u != "" {
		return u
	}
	if u, ok := data["note_uid"].(string); ok && u != "" {
		return u
	}
	return ""
}

// broadcastGM sends an event only to GM connections (private rolls).
func (h *wsHub) broadcastGM(v any) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, c := range h.conns {
		if c.prin.IsGM() {
			c.writeJSON(v)
		}
	}
}

func (h *wsHub) broadcast(v any) {
	uid := eventUID(v)
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, c := range h.conns {
		if uid != "" {
			// Note-scoped event: only deliver to connections whose
			// principal may see the note (ADR-0057). Anonymous and other
			// non-visible principals get nothing note-scoped.
			visible := c.prin.IsGM()
			if !visible && h.vault != nil {
				if n := h.vault.GetNote(uid); n != nil {
					visible = h.vault.Visible(c.prin, *n)
				}
			}
			if !visible {
				continue
			}
		}
		c.writeJSON(v)
	}
}

// broadcastSessionState re-emits the current session state to every
// connection entitled to see it (GM, bound seats, bound display). The
// payload is the same object GET /api/v1/sessions/:id returns, so a
// client that consumes the frame converges without a refetch.
func broadcastSessionState(sess *session.Store, sessionID string) {
	if globalHub == nil || sess == nil || sessionID == "" {
		return
	}
	s, err := sess.GetSession(sessionID)
	if err != nil || s == nil {
		return
	}
	globalHub.mu.Lock()
	defer globalHub.mu.Unlock()
	for _, c := range globalHub.conns {
		allowed := false
		if c.prin.IsGM() {
			allowed = true
		} else if c.prin.IsSeat() && c.prin.Session == sessionID {
			if _, ok, _ := sess.FindSeat(sessionID, c.prin.ID); ok {
				allowed = true
			}
		} else if c.prin.IsDisplay() && c.prin.Session == sessionID {
			allowed = true
		}
		if !allowed {
			continue
		}
		payload := sessionStateMap(s, c.prin)
		c.writeJSON(map[string]any{"v": 1, "type": "session.state", "id": sessionID, "data": payload})
		c.writeJSON(map[string]any{"v": 1, "type": "session.patch", "id": sessionID, "data": payload})
	}
}

func handleWS(w http.ResponseWriter, r *http.Request, vlt *vault.Vault, tokenKey string, hub *wsHub) {
	if r.Header.Get("Upgrade") == "" {
		http.Error(w, "not websocket", http.StatusBadRequest)
		return
	}
	key := r.Header.Get("Sec-WebSocket-Key")
	if key == "" {
		http.Error(w, "missing key", http.StatusBadRequest)
		return
	}
	hj, ok := w.(http.Hijacker)
	if !ok {
		http.Error(w, "hijack unsupported", http.StatusInternalServerError)
		return
	}
	conn, rw, err := hj.Hijack()
	if err != nil {
		return
	}
	accept := base64.StdEncoding.EncodeToString(func() []byte {
		h := sha1.Sum([]byte(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
		return h[:]
	}())
	fmt.Fprintf(rw, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n", accept)
	rw.Flush()
	_ = rw

	prin := principalFromRequest(r, tokenKey)
	c := &wsConn{conn: conn, prin: prin, tokenK: tokenKey}
	hub.add(c)
	defer hub.remove(c)

	role := "anonymous"
	if prin.IsGM() {
		role = "gm"
	}
	c.writeJSON(map[string]any{
		"v":    1,
		"type": "hello",
		"data": map[string]any{"role": role},
	})

	for {
		payload, err := readWSFrame(conn)
		if err != nil {
			break
		}
		var env struct {
			V    int            `json:"v"`
			Type string         `json:"type"`
			ID   string         `json:"id"`
			Data map[string]any `json:"data"`
		}
		if err := json.Unmarshal(payload, &env); err != nil {
			continue
		}
		switch env.Type {
		case "ping":
			c.writeJSON(map[string]any{"v": 1, "type": "pong"})
		case "secret.reveal":
			if !prin.IsGM() {
				c.writeJSON(map[string]any{"v": 1, "type": "error", "data": map[string]any{"code": "forbidden", "message": "gm only"}})
				continue
			}
			noteUID, _ := env.Data["note_uid"].(string)
			blockID, _ := env.Data["block_id"].(string)
			audience := env.Data["audience"]
			// Optional in-place revocation via the reveal message itself.
			if rev, _ := env.Data["revoke"].(bool); rev {
				ra := parseWSAudience(audience)
				if err := vlt.UnrevealSecret(noteUID, blockID, ra); err != nil {
					c.writeJSON(map[string]any{"v": 1, "type": "error", "data": map[string]any{"code": "invalid", "message": err.Error()}})
					continue
				}
				hub.broadcast(map[string]any{
					"v":    1,
					"type": "secret.unrevealed",
					"data": map[string]any{
						"note_uid": noteUID,
						"block_id": blockID,
						"audience": audience,
						"by":       "gm",
					},
				})
				continue
			}
			if rev, _ := env.Data["conceal"].(bool); rev {
				ra := parseWSAudience(audience)
				if err := vlt.UnrevealSecret(noteUID, blockID, ra); err != nil {
					c.writeJSON(map[string]any{"v": 1, "type": "error", "data": map[string]any{"code": "invalid", "message": err.Error()}})
					continue
				}
				hub.broadcast(map[string]any{
					"v":    1,
					"type": "secret.concealed",
					"data": map[string]any{
						"note_uid": noteUID,
						"block_id": blockID,
						"audience": audience,
						"by":       "gm",
					},
				})
				continue
			}
			if rev, _ := env.Data["unreveal"].(bool); rev {
				ra := parseWSAudience(audience)
				if err := vlt.UnrevealSecret(noteUID, blockID, ra); err != nil {
					c.writeJSON(map[string]any{"v": 1, "type": "error", "data": map[string]any{"code": "invalid", "message": err.Error()}})
					continue
				}
				hub.broadcast(map[string]any{
					"v":    1,
					"type": "secret.unrevealed",
					"data": map[string]any{
						"note_uid": noteUID,
						"block_id": blockID,
						"audience": audience,
						"by":       "gm",
					},
				})
				continue
			}
			ra := parseWSAudience(audience)
			if len(ra.Players) == 0 && !ra.All && !ra.Display {
				ra.All = true
			}
			if err := vlt.RevealSecret(noteUID, blockID, ra); err != nil {
				c.writeJSON(map[string]any{"v": 1, "type": "error", "data": map[string]any{"code": "invalid", "message": err.Error()}})
				continue
			}
			hub.broadcast(map[string]any{
				"v":    1,
				"type": "secret.revealed",
				"data": map[string]any{
					"note_uid": noteUID,
					"block_id": blockID,
					"audience": audience,
					"by":       "gm",
				},
			})
		case "secret.unreveal", "secret.un-reveal", "secret.unrevealed":
			if !prin.IsGM() {
				c.writeJSON(map[string]any{"v": 1, "type": "error", "data": map[string]any{"code": "forbidden", "message": "gm only"}})
				continue
			}
			noteUID, _ := env.Data["note_uid"].(string)
			blockID, _ := env.Data["block_id"].(string)
			audience := env.Data["audience"]
			ra := parseWSAudience(audience)
			if err := vlt.UnrevealSecret(noteUID, blockID, ra); err != nil {
				c.writeJSON(map[string]any{"v": 1, "type": "error", "data": map[string]any{"code": "invalid", "message": err.Error()}})
				continue
			}
			hub.broadcast(map[string]any{
				"v":    1,
				"type": "secret.unrevealed",
				"data": map[string]any{
					"note_uid": noteUID,
					"block_id": blockID,
					"audience": audience,
					"by":       "gm",
				},
			})
		case "secret.revoke", "secret.revoked":
			if !prin.IsGM() {
				c.writeJSON(map[string]any{"v": 1, "type": "error", "data": map[string]any{"code": "forbidden", "message": "gm only"}})
				continue
			}
			noteUID, _ := env.Data["note_uid"].(string)
			blockID, _ := env.Data["block_id"].(string)
			audience := env.Data["audience"]
			ra := parseWSAudience(audience)
			if err := vlt.UnrevealSecret(noteUID, blockID, ra); err != nil {
				c.writeJSON(map[string]any{"v": 1, "type": "error", "data": map[string]any{"code": "invalid", "message": err.Error()}})
				continue
			}
			hub.broadcast(map[string]any{
				"v":    1,
				"type": "secret.revoked",
				"data": map[string]any{
					"note_uid": noteUID,
					"block_id": blockID,
					"audience": audience,
					"by":       "gm",
				},
			})
		case "secret.conceal", "secret.concealed", "secret.hide", "secret.hidden":
			if !prin.IsGM() {
				c.writeJSON(map[string]any{"v": 1, "type": "error", "data": map[string]any{"code": "forbidden", "message": "gm only"}})
				continue
			}
			noteUID, _ := env.Data["note_uid"].(string)
			blockID, _ := env.Data["block_id"].(string)
			audience := env.Data["audience"]
			ra := parseWSAudience(audience)
			if err := vlt.UnrevealSecret(noteUID, blockID, ra); err != nil {
				c.writeJSON(map[string]any{"v": 1, "type": "error", "data": map[string]any{"code": "invalid", "message": err.Error()}})
				continue
			}
			btype := "secret.concealed"
			if env.Type == "secret.hide" || env.Type == "secret.hidden" {
				btype = "secret.hidden"
			}
			hub.broadcast(map[string]any{
				"v":    1,
				"type": btype,
				"data": map[string]any{
					"note_uid": noteUID,
					"block_id": blockID,
					"audience": audience,
					"by":       "gm",
				},
			})
		default:
			// ignore
		}
	}
	conn.Close()
}

func readWSFrame(conn net.Conn) ([]byte, error) {
	header := make([]byte, 2)
	if _, err := io.ReadFull(conn, header); err != nil {
		return nil, err
	}
	opcode := header[0] & 0x0f
	masked := header[1]&0x80 != 0
	length := int(header[1] & 0x7f)
	if length == 126 {
		ext := make([]byte, 2)
		if _, err := io.ReadFull(conn, ext); err != nil {
			return nil, err
		}
		length = int(binary.BigEndian.Uint16(ext))
	} else if length == 127 {
		ext := make([]byte, 8)
		if _, err := io.ReadFull(conn, ext); err != nil {
			return nil, err
		}
		length = int(binary.BigEndian.Uint64(ext))
	}
	var mask [4]byte
	if masked {
		if _, err := io.ReadFull(conn, mask[:]); err != nil {
			return nil, err
		}
	}
	payload := make([]byte, length)
	if _, err := io.ReadFull(conn, payload); err != nil {
		return nil, err
	}
	if masked {
		for i := 0; i < len(payload); i++ {
			payload[i] ^= mask[i%4]
		}
	}
	switch opcode {
	case 8:
		return nil, io.EOF
	case 9:
		_ = writeWSFrame(conn, 0xA, payload)
		return readWSFrame(conn)
	case 10:
		return readWSFrame(conn)
	}
	if opcode != 1 && opcode != 2 {
		return readWSFrame(conn)
	}
	return payload, nil
}

func writeWSFrame(conn net.Conn, opcode byte, payload []byte) error {
	header := []byte{0x80 | opcode}
	n := len(payload)
	switch {
	case n < 126:
		header = append(header, byte(n))
	case n < 65536:
		header = append(header, 126, byte(n>>8), byte(n&0xff))
	default:
		header = append(header, 127)
		b := make([]byte, 8)
		binary.BigEndian.PutUint64(b, uint64(n))
		header = append(header, b...)
	}
	if _, err := conn.Write(header); err != nil {
		return err
	}
	_, err := conn.Write(payload)
	return err
}

var _ = bufio.NewReader
var _ = slog.Default

// parseWSAudience converts the loose WebSocket audience payload into the vault's
// RevealAudience, mirroring the previous inline parsing. A missing audience
// yields an empty audience (which the vault interprets as "all" on reveal and
// "everything" on un-reveal).
func parseWSAudience(audience any) vault.RevealAudience {
	return vault.ToRevealAudience(audience)
}
