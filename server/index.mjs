import { loadLocalEnv, loadConfig } from './config.mjs'
import { createApp } from './app.mjs'

const nodeMajor = Number(process.versions.node.split('.')[0])
if (nodeMajor < 24 || nodeMajor >= 27) {
  console.error('Cly requires Node.js 24, 25 or 26. Install Node.js 24 LTS, then start Cly again.')
  process.exit(1)
}
try {
  loadLocalEnv()
  const config = loadConfig(process.env)
  const app = createApp({ config })
  app.server.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? `Port ${config.port} is already in use. Close the previous Cly window or change CLY_PORT and CLY_PUBLIC_ORIGIN.` : 'Cly could not start. Check the listen address and file permissions.')
    process.exitCode = 1
  })
  app.server.listen(config.port, config.host, () => {
    console.log(`Cly tutor: ${config.publicOrigin}`)
    console.log(config.provider === 'mock' ? 'MOCK MODE: saved reference responses; no Gemini voice or model call.' : 'Gemini mode: API key stays on this server.')
    if (config.provider === 'gemini' && !config.apiKey) console.log('Add GEMINI_API_KEY to .env and restart for text and voice. Interface and profile checks remain available.')
    console.log(config.mode === 'demo' ? 'Local mode (CLY_MODE=demo): no question bank is bundled. Set CLY_MODE=site for the website integration.' : 'Website mode. Open Cly through your signed-in site integration.')
  })
  let stopping = false
  async function stop() { if (stopping) return; stopping = true; await app.close(); process.exit(0) }
  process.once('SIGINT', stop); process.once('SIGTERM', stop)
} catch (error) {
  // Startup validation errors are authored messages, never raw environment values.
  console.error(error instanceof Error ? error.message : 'Cly could not start.')
  process.exitCode = 1
}
