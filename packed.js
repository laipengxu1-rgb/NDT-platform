// The .ndt suffix keeps the gzip payload independent of server compression settings.
export async function unpack(file, signal) {
  const url = new URL(file, document.baseURI);
  url.pathname += '.ndt';
  const response = await fetch(url, {signal});
  if (!response.ok) throw new Error('Could not load ' + url.pathname);
  if (!globalThis.DecompressionStream) throw new Error('Open this demo in a current browser with gzip support.');
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip')));
}
