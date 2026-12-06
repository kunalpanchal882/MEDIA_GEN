export const color = {
  accent: '#FF9933',
  muted: '#808080',
  ok: '#4CAF50',
  warn: '#FFC107',
  error: '#F44336',
  focus: '#2196F3',
};

export const statusColor = (status: string | null): string =>
  status === 'ready' || status === 'completed' || status === 'accepted'
    ? color.ok
    : status === 'failed' || status === 'rejected'
      ? color.error
      : color.warn;
