import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import Fastify, {
    type FastifyInstance,
    type FastifyReply,
    type FastifyRequest,
} from 'fastify';
import {
    DomainError,
    DomainService,
    actorFromUser,
    type Actor,
    type DemoUser,
} from '@demo/domain';

const SESSION_COOKIE = 'demo_session';
const SESSION_TTL_MS = 8 * 60 * 60 * 1000;

type Session = {
    userId: string;
    expiresAt: number;
};

type PublicUser = {
    id: string;
    email: string;
    name: string;
    role: DemoUser['role'];
};

export type BuildAppOptions = {
    service?: DomainService;
    logger?: boolean;
    cookieSecure?: boolean;
    allowedOrigins?: string[];
};

function defaultAllowedOrigins(): string[] {
    const configured = process.env.DEMO_WEB_ORIGINS?.split(',')
        .map(origin => origin.trim())
        .filter(Boolean);
    if (configured && configured.length > 0) return configured;
    return ['http://127.0.0.1:5173', 'http://localhost:5173'];
}

function publicUser(user: DemoUser): PublicUser {
    return {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
    };
}

function bodyObject(request: FastifyRequest): Record<string, unknown> {
    if (
        typeof request.body === 'object' &&
        request.body !== null &&
        !Array.isArray(request.body)
    ) {
        return request.body as Record<string, unknown>;
    }
    return {};
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
    const service = options.service ?? new DomainService();
    const allowedOrigins = new Set(
        options.allowedOrigins ?? defaultAllowedOrigins()
    );
    const sessions = new Map<string, Session>();
    const app = Fastify({ logger: options.logger ?? false });

    await app.register(cookie);

    app.setErrorHandler((error, request, reply) => {
        if (error instanceof DomainError) {
            return reply.status(error.statusCode).send({ error: error.message });
        }
        request.log.error(error);
        return reply
            .status(500)
            .send({ error: 'Unexpected demo server error. Reset the demo and try again.' });
    });

    function actorFromRequest(request: FastifyRequest): Actor | null {
        const sessionId = request.cookies[SESSION_COOKIE];
        if (!sessionId) return null;

        const session = sessions.get(sessionId);
        if (!session) return null;
        if (session.expiresAt <= Date.now()) {
            sessions.delete(sessionId);
            return null;
        }

        return actorFromUser(service.getUser(session.userId));
    }

    function assertMutationOrigin(request: FastifyRequest): void {
        const originHeader = request.headers.origin;
        if (originHeader === undefined) return;

        let origin: string;
        try {
            origin = new URL(originHeader).origin;
        } catch {
            throw new DomainError('Request origin is not allowed.', 403);
        }
        if (!allowedOrigins.has(origin)) {
            throw new DomainError('Request origin is not allowed.', 403);
        }
    }

    function setSession(reply: FastifyReply, user: DemoUser): void {
        const sessionId = randomUUID();
        sessions.set(sessionId, {
            userId: user.id,
            expiresAt: Date.now() + SESSION_TTL_MS,
        });
        reply.setCookie(SESSION_COOKIE, sessionId, {
            httpOnly: true,
            sameSite: 'lax',
            secure: options.cookieSecure ?? false,
            path: '/',
            maxAge: SESSION_TTL_MS / 1000,
        });
    }

    app.get('/api/health', async () => ({
        ok: true,
        app: 'workspace-domain-demo',
    }));

    app.get('/api/auth/me', async request => {
        return { user: actorFromRequest(request) };
    });

    app.post('/api/auth/login', async (request, reply) => {
        assertMutationOrigin(request);
        const body = bodyObject(request);
        const email = body.email;
        const password = body.password;
        if (typeof email !== 'string' || typeof password !== 'string') {
            throw new DomainError('Enter the demo email and password.', 400);
        }

        const user = service.authenticate(email, password);
        if (!user) {
            throw new DomainError('Those demo credentials do not match an account.', 401);
        }

        setSession(reply, user);
        return { user: publicUser(user) };
    });

    app.post('/api/auth/logout', async (request, reply) => {
        assertMutationOrigin(request);
        const sessionId = request.cookies[SESSION_COOKIE];
        if (sessionId) sessions.delete(sessionId);
        reply.clearCookie(SESSION_COOKIE, { path: '/' });
        return { ok: true };
    });

    app.get('/api/demo/state', async () => service.getDemoState());

    app.get('/api/brands', async request => {
        const actor = actorFromRequest(request);
        return { brands: service.listBrands(actor) };
    });

    app.get<{ Params: { slug: string } }>(
        '/api/brands/:slug/domains',
        async request => {
            const actor = actorFromRequest(request);
            return service.getBrandDomains(actor, request.params.slug);
        }
    );

    app.post<{ Params: { slug: string } }>(
        '/api/brands/:slug/domains/workspace',
        async request => {
            assertMutationOrigin(request);
            const actor = actorFromRequest(request);
            const body = bodyObject(request);
            const workspaceDomain = body.workspaceDomain;
            if (typeof workspaceDomain !== 'string' || workspaceDomain.trim() === '') {
                throw new DomainError('Choose a workspace domain first.', 400);
            }
            return service.allocateWorkspaceSubdomain(
                actor,
                request.params.slug,
                workspaceDomain
            );
        }
    );

    app.post<{ Params: { slug: string; domain: string } }>(
        '/api/brands/:slug/domains/:domain/verify',
        async request => {
            assertMutationOrigin(request);
            const actor = actorFromRequest(request);
            return service.verifyWorkspaceSubdomain(
                actor,
                request.params.slug,
                request.params.domain
            );
        }
    );

    app.get('/api/workspace/domains', async request => {
        const actor = actorFromRequest(request);
        return { domains: service.getWorkspaceDomains(actor) };
    });

    app.get('/api/audit', async request => {
        const actor = actorFromRequest(request);
        return { events: service.getAudit(actor) };
    });

    app.patch('/api/demo/cloudflare', async request => {
        assertMutationOrigin(request);
        const actor = actorFromRequest(request);
        const body = bodyObject(request);
        if (typeof body.available !== 'boolean') {
            throw new DomainError('`available` must be true or false.', 400);
        }
        return service.setCloudflareAvailable(actor, body.available);
    });

    app.post('/api/demo/reset', async request => {
        assertMutationOrigin(request);
        const actor = actorFromRequest(request);
        return service.resetDemo(actor);
    });

    return app;
}
