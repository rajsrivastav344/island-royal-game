/**
 * Island Royale - Game Server
 * Node.js WebSocket server for real-time multiplayer.
 *
 * Run with: node server.js
 * Requires: npm install ws uuid
 */

const WebSocket = require('ws');
const { v4: uuidv4 } = require('uuid');

const PORT = 8080;
const wss = new WebSocket.Server({ port: PORT });

// Room structure: { roomId -> { players: Map<id, playerState> } }
const rooms = new Map();

console.log(`🏝️  Island Royale Server running on ws://localhost:${PORT}`);

wss.on('connection', (ws, req) => {
  const url = new URL(req.url, `ws://localhost:${PORT}`);
  const roomId = url.pathname.replace('/game/', '').replace('/game', '') || 'default';
  const playerId = uuidv4();

  // Join or create room
  if (!rooms.has(roomId)) {
    rooms.set(roomId, { players: new Map(), startTime: Date.now() });
    console.log(`[Room] Created room: ${roomId}`);
  }

  const room = rooms.get(roomId);
  room.players.set(playerId, {
    id: playerId,
    x: 500, y: 500,
    aimX: 1, aimY: 0,
    hp: 100, armor: 0,
    weapon: 'assault_rifle',
    isDead: false,
    lastSeen: Date.now(),
  });

  console.log(`[Join] Player ${playerId} joined room ${roomId} (${room.players.size} players)`);

  // Send welcome
  ws.send(JSON.stringify({
    type: 'welcome',
    playerId,
    roomId,
    playerCount: room.players.size,
  }));

  // Broadcast join to others
  broadcast(room, playerId, JSON.stringify({
    type: 'player_joined',
    playerId,
    playerCount: room.players.size,
  }));

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw.toString());
      handleMessage(ws, room, playerId, msg);
    } catch (e) {
      console.error('[Msg Error]', e.message);
    }
  });

  ws.on('close', () => {
    room.players.delete(playerId);
    console.log(`[Leave] Player ${playerId} left room ${roomId}`);

    broadcast(room, playerId, JSON.stringify({
      type: 'player_eliminated',
      name: `Player_${playerId.slice(0, 6)}`,
      eliminatedBy: 'disconnect',
    }));

    if (room.players.size === 0) {
      rooms.delete(roomId);
      console.log(`[Room] Closed empty room: ${roomId}`);
    }
  });

  ws.on('error', (err) => console.error(`[WS Error] ${err.message}`));
});

function handleMessage(ws, room, senderId, msg) {
  switch (msg.type) {
    case 'player_update': {
      const player = room.players.get(senderId);
      if (!player) return;

      // Validate — anti-cheat: cap movement speed
      const dx = Math.abs(msg.x - player.x);
      const dy = Math.abs(msg.y - player.y);
      const maxStep = 10; // ~200px/s at 20 updates/s
      if (dx < maxStep * 5 && dy < maxStep * 5) {
        player.x = msg.x;
        player.y = msg.y;
      }
      player.aimX = msg.aimX;
      player.aimY = msg.aimY;
      player.hp = msg.hp;
      player.weapon = msg.weapon;
      player.lastSeen = Date.now();

      // Broadcast to room
      broadcast(room, senderId, JSON.stringify({
        type: 'player_update',
        id: senderId,
        x: player.x,
        y: player.y,
        aimX: player.aimX,
        aimY: player.aimY,
        hp: player.hp,
        weapon: player.weapon,
      }));
      break;
    }

    case 'fire': {
      broadcast(room, senderId, JSON.stringify({
        type: 'bullet_fired',
        ownerId: senderId,
        x: msg.x,
        y: msg.y,
        aimX: msg.aimX,
        aimY: msg.aimY,
        weapon: msg.weapon,
      }));
      break;
    }

    case 'hit': {
      const victim = room.players.get(msg.victimId);
      if (!victim) return;
      victim.hp = Math.max(0, victim.hp - msg.damage);

      broadcast(room, null, JSON.stringify({
        type: 'player_damaged',
        victimId: msg.victimId,
        hp: victim.hp,
        damage: msg.damage,
      }));

      if (victim.hp <= 0 && !victim.isDead) {
        victim.isDead = true;
        broadcast(room, null, JSON.stringify({
          type: 'player_eliminated',
          name: `Player_${msg.victimId.slice(0, 6)}`,
          eliminatedBy: senderId,
        }));
      }
      break;
    }
  }
}

function broadcast(room, excludeId, message) {
  room.players.forEach((_, id) => {
    if (id === excludeId) return;
    const client = [...wss.clients].find(ws =>
      ws.readyState === WebSocket.OPEN
    );
    if (client) {
      try { client.send(message); } catch (_) {}
    }
  });
}

// Zone shrink broadcast every 5s
setInterval(() => {
  rooms.forEach((room) => {
    const elapsed = (Date.now() - room.startTime) / 1000;
    const phase = Math.min(Math.floor(elapsed / 60), 4);
    const radii = [450, 300, 180, 80, 30];
    broadcast(room, null, JSON.stringify({
      type: 'zone_update',
      radius: radii[phase] || 30,
      phase,
      elapsed,
    }));
  });
}, 5000);
