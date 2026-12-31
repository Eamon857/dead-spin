// Only install in the isolated browser contexts created by Playwright.
// Never touch a player's browser, the application's defaults, or OS volume.
export async function silentPage(page) {
  // Install on the whole test context so a duplicate tab is silent from its
  // first script, even before Playwright receives the popup event.
  const context = page.context();
  await context.addInitScript(isolateAudioOutput);
  await context.addInitScript(() => {
    localStorage.setItem('ds.bgm', 'off');
    localStorage.setItem('ds.sfx', 'off');
  });
  // No media requests should be made at all in ordinary gameplay checks.
  await context.route('**/sound/**', (route) => route.abort('blockedbyclient'));
}

// The dedicated audio suite must exercise the native playback clocks, loop,
// pause, resume and source scheduling. Isolate its outputs before navigation.
// This function runs inside the test page and must not close over Node values.
export function isolateAudioOutput() {
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    this.defaultMuted = true;
    this.muted = true;
    this.volume = 0;
    if (!this.muted || this.volume !== 0) throw new Error('Unmuted media in audio regression');
    return play.apply(this, args);
  };
  const connect = AudioNode.prototype.connect;
  window.isolatedDestinations = 0;
  AudioNode.prototype.connect = function (node, ...args) {
    if (node === this.context.destination) {
      // Leave the last filter disconnected. The real context and all of its
      // scheduled sources can run, but no signal reaches the device.
      window.isolatedDestinations++;
      return node;
    }
    return connect.call(this, node, ...args);
  };
}
