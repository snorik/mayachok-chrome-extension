export function isFinmayak(url) {
  try {
    return new URL(url).origin === 'https://finmayak.com';
  } catch {
    return false;
  }
}

export function fundIdFromUrl(url) {
  if (!isFinmayak(url)) return null;
  const match = /^\/funds\/([1-9]\d*)\/?$/.exec(new URL(url).pathname);
  const id = match ? Number(match[1]) : null;
  return Number.isSafeInteger(id) ? id : null;
}
