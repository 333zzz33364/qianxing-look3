import { once } from 'node:events'

// https://fetch.spec.whatwg.org/#port-blocking — these ports can bind successfully
// but cannot be used for an HTTP request from a browser or Node's fetch().
const FETCH_BLOCKED_PORTS = new Set([
  0, 1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95,
  101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179,
  389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532, 540, 548, 554, 556, 563, 587, 601, 636,
  989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566,
  6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
])

export async function listenOnWebPort(server, host, port) {
  let actualPort
  for (let attempt = 0; attempt < 5; attempt++) {
    await once(server.listen(port, host), 'listening')
    actualPort = server.address().port
    if (port !== 0 || !FETCH_BLOCKED_PORTS.has(actualPort)) return actualPort
    await new Promise((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose()))
  }
  throw new Error(`Could not allocate a Fetch-compatible port after 5 attempts (last blocked port: ${actualPort})`)
}
