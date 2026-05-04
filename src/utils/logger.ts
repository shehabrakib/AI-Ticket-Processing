import pino from 'pino';

const PII_FIELDS = ['customer_email', 'body', 'customer_response_draft'];

export const logger = pino({
  level: process.env.NODE_ENV === 'production' ? 'info' : 'debug',
  transport:
    process.env.NODE_ENV !== 'production'
      ? { target: 'pino-pretty', options: { colorize: true } }
      : undefined,
  serializers: {
    metadata: (metadata: Record<string, unknown>) => {
      if (!metadata || typeof metadata !== 'object') return metadata;
      const sanitized = { ...metadata };
      for (const field of PII_FIELDS) {
        if (field in sanitized) delete sanitized[field];
      }
      return sanitized;
    },
  },
});
