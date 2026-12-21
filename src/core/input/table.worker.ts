import { readTable } from './readTable'

self.onmessage = async (e: MessageEvent<File>) => {
  try {
    const rows = readTable(e.data.name, new Uint8Array(await e.data.arrayBuffer()))
    self.postMessage({ rows })
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : String(err) })
  }
}
