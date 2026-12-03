/* global http, TOXIPROXY_URL, NET -- provided by Maestro */
// Cuts or restores the phones' only route to the server (Toxiproxy), on both platforms.
const reply = http.post(`${TOXIPROXY_URL}/proxies/edge`, {
  body: JSON.stringify({ enabled: NET === 'on' }),
});
if (!reply.ok) throw new Error(`toxiproxy refused: ${reply.status}`);
