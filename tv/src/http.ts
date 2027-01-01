export function responseText({ status, data }: { status: number; data: unknown }): string {
  if (status !== 200 || data == null) return ''
  return typeof data === 'string' ? data : JSON.stringify(data)
}
