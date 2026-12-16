import { buildApp } from './app.js';

const port = Number(process.env.PORT ?? 4400);
const host = process.env.HOST ?? '127.0.0.1';

const app = await buildApp({
    logger: process.env.NODE_ENV !== 'test',
    cookieSecure: process.env.DEMO_COOKIE_SECURE === 'true',
});

try {
    await app.listen({ port, host });
    app.log.info(`Demo API listening on http://${host}:${port}`);
} catch (error) {
    app.log.error(error);
    process.exit(1);
}
