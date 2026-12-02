import { existsSync, readFileSync, writeFileSync, renameSync, chmodSync, lstatSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { ROOT, loadConfig } from '../server/config.mjs'

function hidden(prompt) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY || !process.stdout.isTTY) return reject(new Error('Run setup in an interactive terminal, or edit .env locally. The API key is never accepted as a command-line argument.'))
    process.stdout.write(prompt)
    const oldRaw = process.stdin.isRaw
    process.stdin.setRawMode(true); process.stdin.resume(); process.stdin.setEncoding('utf8')
    let value = ''
    function cleanup() { process.stdin.off('data', receive); process.stdin.setRawMode(Boolean(oldRaw)); process.stdin.pause(); process.stdout.write('\n') }
    function receive(chunk) {
      for (const character of chunk) {
        if (character === '\u0003') { cleanup(); reject(new Error('Setup cancelled. The existing file was not changed.')); return }
        if (character === '\r' || character === '\n') { cleanup(); resolve(value.trim()); return }
        if (character === '\u007f' || character === '\b') value = value.slice(0, -1)
        else if (character >= ' ' && character <= '~' && value.length < 256) value += character
      }
    }
    process.stdin.on('data', receive)
  })
}
try {
  const target = resolve(ROOT, '.env')
  if (existsSync(target) && lstatSync(target).isSymbolicLink()) throw new Error('Refusing to replace a linked .env file. Edit the real configuration file directly.')
  const text = existsSync(target) ? readFileSync(target, 'utf8') : readFileSync(resolve(ROOT, '.env.example'), 'utf8')
  const existing = parseEnv(text)
  console.log('Cly uses a Google AI Studio Gemini Developer API key for text and live voice.')
  console.log('Paste it here on your computer. Input is hidden. Press Enter to keep an existing key.')
  const key = await hidden('Gemini API key: ')
  const apiKey = key || existing.GEMINI_API_KEY || ''
  if (!apiKey) throw new Error('No key saved. Add GEMINI_API_KEY to .env before starting Cly.')
  loadConfig({ ...existing, GEMINI_API_KEY: apiKey })
  const lines = text.split(/\r?\n/).filter(line => !/^\s*GEMINI_API_KEY\s*=/.test(line))
  lines.push(`GEMINI_API_KEY=${apiKey}`)
  const temp = resolve(ROOT, `.env.setup-${process.pid}`)
  writeFileSync(temp, lines.join('\n').replace(/\n+$/,'') + '\n', { mode: 0o600, flag: 'wx' })
  renameSync(temp, target)
  if (process.platform !== 'win32') chmodSync(target, 0o600)
  console.log('Key saved. Start Cly, then test a typed explanation and voice. No API request or paid generation was made by setup.')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
