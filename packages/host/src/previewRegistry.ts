export class Registry {
  private current?: { id: string; expires: number; winner?: string }
  arm(id: string, expires: number) {
    this.current = { id, expires }
  }
  claim(id: string, document: string, time = Date.now()) {
    const c = this.current
    if (!c || c.id !== id || c.winner || time >= c.expires) return false
    c.winner = document
    return true
  }
  clear() {
    this.current = undefined
  }
}
