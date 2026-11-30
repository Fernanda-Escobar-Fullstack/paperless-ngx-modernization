import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { resolve } from 'node:path'

async function promptUsername() {
  const terminal = createInterface({ input: stdin, output: stdout })
  try {
    return (await terminal.question('Keycloak test username: ')).trim()
  } finally {
    terminal.close()
  }
}

function promptHidden(label) {
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== 'function') {
    throw new Error('No interactive terminal is available. Set E2E_KEYCLOAK_USERNAME and E2E_KEYCLOAK_PASSWORD for non-interactive runs.')
  }

  return new Promise((resolvePrompt, rejectPrompt) => {
    let password = ''
    const wasRaw = Boolean(stdin.isRaw)
    stdout.write(label)
    stdin.setRawMode(true)
    stdin.resume()

    const cleanup = () => {
      stdin.off('data', onData)
      stdin.setRawMode(wasRaw)
      stdout.write('\n')
    }

    const onData = chunk => {
      for (const character of chunk.toString('utf8')) {
        if (character === '\u0003') {
          cleanup()
          rejectPrompt(new Error('Credential prompt was cancelled.'))
          return
        }
        if (character === '\r' || character === '\n') {
          cleanup()
          resolvePrompt(password)
          return
        }
        if (character === '\u007f' || character === '\b') {
          password = password.slice(0, -1)
          continue
        }
        if (character >= ' ') password += character
      }
    }

    stdin.on('data', onData)
  })
}

async function main() {
  const playwrightArguments = process.argv.slice(2)
  const hasUsername = Boolean(process.env.E2E_KEYCLOAK_USERNAME)
  const hasPassword = Boolean(process.env.E2E_KEYCLOAK_PASSWORD)

  // PowerShell provides a native hidden secure-string prompt on Windows.
  if (process.platform === 'win32' && (!hasUsername || !hasPassword)) {
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-File',
      resolve('support', 'run-e2e.ps1'),
      '-PlaywrightArgsJson',
      JSON.stringify(playwrightArguments),
    ], { stdio: 'inherit', env: process.env })
    process.exitCode = await new Promise((resolveExit, reject) => {
      child.once('error', reject)
      child.once('exit', (code, signal) => resolveExit(code ?? (signal ? 1 : 0)))
    })
    return
  }

  if ((!hasUsername || !hasPassword) && (!stdin.isTTY || !stdout.isTTY)) {
    throw new Error('No interactive terminal is available. Set E2E_KEYCLOAK_USERNAME and E2E_KEYCLOAK_PASSWORD for non-interactive runs.')
  }

  const username = process.env.E2E_KEYCLOAK_USERNAME || await promptUsername()
  const password = process.env.E2E_KEYCLOAK_PASSWORD || await promptHidden('Keycloak test password (input hidden): ')
  if (!username || !password) throw new Error('A Keycloak test username and password are required.')

  const cli = resolve('node_modules', '@playwright', 'test', 'cli.js')
  const child = spawn(process.execPath, [cli, 'test', '--config', 'playwright.config.ts', ...playwrightArguments], {
    stdio: 'inherit',
    env: {
      ...process.env,
      E2E_KEYCLOAK_USERNAME: username,
      E2E_KEYCLOAK_PASSWORD: password,
    },
  })

  const exitCode = await new Promise((resolveExit, reject) => {
    child.once('error', reject)
    child.once('exit', (code, signal) => resolveExit(code ?? (signal ? 1 : 0)))
  })

  const reportEnvironment = { ...process.env }
  delete reportEnvironment.E2E_KEYCLOAK_USERNAME
  delete reportEnvironment.E2E_KEYCLOAK_PASSWORD
  const reportChild = spawn(process.execPath, [resolve('support', 'generate-summary.mjs')], {
    stdio: 'inherit',
    env: reportEnvironment,
  })
  const reportExitCode = await new Promise((resolveExit, reject) => {
    reportChild.once('error', reject)
    reportChild.once('exit', (code, signal) => resolveExit(code ?? (signal ? 1 : 0)))
  })
  process.exitCode = exitCode || reportExitCode
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : 'Could not start the E2E test runner.')
  process.exitCode = 1
})
