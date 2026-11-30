import net from 'node:net'
import { spawn } from 'node:child_process'

const forwards = [
  { local: 5173, host: 'e2e-ui', remote: 8080 },
  { local: 8080, host: 'keycloak', remote: 8080 },
  { local: 8085, host: 'kong', remote: 8000 },
]

const servers = []
for (const forward of forwards) {
  for (const loopback of ['127.0.0.1', '::1']) {
    const server = net.createServer(client => {
      const upstream = net.connect(forward.remote, forward.host, () => client.pipe(upstream).pipe(client))
      upstream.on('error', () => client.destroy())
      client.on('error', () => upstream.destroy())
    })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(forward.local, loopback, resolve)
    })
    servers.push(server)
  }
}

const child = spawn('npm', ['run', 'test:e2e'], { stdio: 'inherit', env: process.env, shell: process.platform === 'win32' })
const close = async () => Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))))
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal))
child.once('error', async error => { console.error(`Could not start Playwright: ${error.name}`); await close(); process.exitCode = 1 })
child.once('exit', async code => { await close(); process.exitCode = code ?? 1 })
