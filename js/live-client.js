// Raw WebSocket client for the Gemini Live API (BidiGenerateContent).
// Docs: https://ai.google.dev/api/live

const WS_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.';

/** Short-lived tokens and API keys are accepted on different methods. */
export function socketUrl(auth) {
  return auth.token
    ? `${WS_BASE}BidiGenerateContentConstrained?access_token=${encodeURIComponent(auth.token)}`
    : `${WS_BASE}BidiGenerateContent?key=${encodeURIComponent(auth.key)}`;
}

export class LiveClient extends EventTarget {
  constructor({ debug = false } = {}) {
    super();
    this.debug = debug;
    this.ws = null;
    this.ready = false;
  }

  emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  /** Opens the socket, sends setup, resolves when setupComplete arrives. */
  connect(auth, setup) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(socketUrl(auth));
      this.ws = ws;
      this.ready = false;

      ws.onopen = () => {
        this.log('→ setup', setup);
        ws.send(JSON.stringify({ setup }));
      };

      ws.onmessage = async (ev) => {
        const raw = typeof ev.data === 'string' ? ev.data : await ev.data.text();
        let msg;
        try {
          msg = JSON.parse(raw);
        } catch {
          this.log('non-JSON message', raw);
          return;
        }
        if (msg.setupComplete !== undefined) {
          this.ready = true;
          this.everReady = true;
          this.log('← setupComplete');
          if (!settled) {
            settled = true;
            resolve();
          }
          return;
        }
        this.handle(msg);
      };

      ws.onerror = () => {
        this.log('socket error');
      };

      ws.onclose = (ev) => {
        this.ready = false;
        this.log(`socket closed code=${ev.code} reason=${ev.reason}`);
        if (!settled) {
          settled = true;
          const err = new Error(ev.reason || `Connection closed (code ${ev.code})`);
          err.code = ev.code;
          reject(err);
        }
        if (this.ws === ws) this.ws = null;
        this.emit('close', { code: ev.code, reason: ev.reason });
      };
    });
  }

  handle(msg) {
    if (msg.serverContent) {
      const sc = msg.serverContent;
      if (sc.interrupted) this.emit('interrupted');
      const parts = sc.modelTurn?.parts || [];
      for (const p of parts) {
        if (p.inlineData?.data && (p.inlineData.mimeType || '').startsWith('audio/')) {
          this.emit('audio', p.inlineData.data);
        } else if (p.inlineData?.data && !p.inlineData.mimeType) {
          this.emit('audio', p.inlineData.data);
        } else if (p.text && !p.thought) {
          this.emit('text', p.text);
        }
      }
      if (sc.inputTranscription?.text) this.emit('inputTranscript', sc.inputTranscription.text);
      if (sc.outputTranscription?.text) this.emit('outputTranscript', sc.outputTranscription.text);
      if (sc.generationComplete) this.emit('generationComplete');
      if (sc.turnComplete) this.emit('turnComplete', { status: sc.interactionStatus });
      if (sc.waitingForInput) this.emit('waitingForInput');
      if (this.debug && !parts.length) this.log('← serverContent', sc);
    }
    if (msg.toolCall) {
      this.log('← toolCall', msg.toolCall);
      this.emit('toolCall', msg.toolCall.functionCalls || []);
    }
    if (msg.toolCallCancellation) {
      this.log('← toolCallCancellation', msg.toolCallCancellation);
      this.emit('toolCallCancellation', msg.toolCallCancellation.ids || []);
    }
    if (msg.goAway) {
      this.log('← goAway', msg.goAway);
      this.emit('goAway', msg.goAway);
    }
    if (msg.sessionResumptionUpdate) {
      this.emit('resumption', msg.sessionResumptionUpdate);
    }
    if (msg.usageMetadata) {
      this.emit('usage', msg.usageMetadata);
    }
  }

  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }

  sendAudio(b64) {
    return this.send({ realtimeInput: { audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } } });
  }

  sendImage(b64jpeg) {
    this.log('→ image frame');
    return this.send({ realtimeInput: { video: { data: b64jpeg, mimeType: 'image/jpeg' } } });
  }

  sendText(text) {
    this.log('→ text', text);
    return this.send({ realtimeInput: { text } });
  }

  /** Adds context to the conversation without asking for a reply. */
  sendContext(text) {
    return this.send({
      clientContent: { turns: [{ role: 'user', parts: [{ text }] }], turnComplete: false },
    });
  }

  sendToolResponse(functionResponses) {
    this.log('→ toolResponse', functionResponses);
    return this.send({ toolResponse: { functionResponses } });
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close(1000, 'bye');
      } catch {}
    }
    this.ws = null;
    this.ready = false;
  }

  log(...args) {
    if (this.debug) console.log('%c[live]', 'color:#7c3aed', ...args);
    this.emit('log', args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a).slice(0, 400))).join(' '));
  }
}
