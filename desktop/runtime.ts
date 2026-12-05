import { start } from '../server/main.ts'
import { safeMessage } from '../server/errors.ts'

const parent = process.parentPort!
parent.on('message', async ({ data }) => {
  if (data.type !== 'start') return
  try {
    const server = await start(data.options)
    parent.on('message', async ({ data }) => {
      if (data.type === 'stop') {
        await server.stop()
        process.exit(0)
      }
    })
    parent.postMessage({ type: 'ready', node: process.versions.node })
  } catch (e) {
    // Shown in a dialog: the app's own words as written, anything else (which may quote page text) by its kind.
    const port = (e as NodeJS.ErrnoException).code === 'EADDRINUSE'
    parent.postMessage({ type: 'error', error: port ? 'The notebook server could not get its port: another program is using it.' : `The notebook server could not start: ${safeMessage(e)}` })
    process.exitCode = 1
  }
})
