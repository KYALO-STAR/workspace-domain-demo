import { randomUUID } from 'node:crypto';
import {
    DomainError,
    assertBrandDomain,
    findWebDnsConflicts,
    isApexDomain,
    isUsableWorkspaceDomain,
    pagesCnameTarget,
    verificationRecordName,
    workspaceSubdomain,
} from './domains.js';
import { FakeCloudflareProvider, type FakeDnsRecord } from './fake-cloudflare.js';
import {
    DEMO_TENANT_ID,
    DEMO_TENANT_NAME,
    DemoStore,
} from './store.js';
import type {
    Actor,
    AllocationResult,
    AuditEvent,
    Brand,
    BrandDomain,
    BrandDomainStatus,
    BrandDomainsResponse,
    BrandDomainView,
    BrandView,
    DemoState,
    DemoUser,
    VerificationResult,
    WorkspaceDomain,
    WorkspaceDomainAllocation,
    WorkspaceDomainOption,
    WorkspaceDomainView,
} from './types.js';

export class DomainService {
    private readonly provider: FakeCloudflareProvider;

    constructor(private readonly store: DemoStore = new DemoStore()) {
        this.provider = new FakeCloudflareProvider(store.cloudflare);
    }

    authenticate(email: string, password: string): DemoUser | null {
        const normalized = email.trim().toLowerCase();
        return (
            this.store.users.find(
                user => user.email === normalized && user.password === password
            ) ?? null
        );
    }

    getUser(userId: string): DemoUser | null {
        return this.store.users.find(user => user.id === userId) ?? null;
    }

    getDemoState(): DemoState {
        return {
            cloudflareAvailable: this.store.cloudflare.available,
            tenantName: DEMO_TENANT_NAME,
        };
    }

    listBrands(actor: Actor | null): BrandView[] {
        const tenantId = actor?.tenantId ?? DEMO_TENANT_ID;
        return this.store.brands
            .filter(brand => brand.tenantId === tenantId)
            .map(brand => this.toBrandView(brand, actor));
    }

    getBrandDomains(actor: Actor | null, slug: string): BrandDomainsResponse {
        const brand = this.findBrandForRead(actor, slug);
        const domains: BrandDomainView[] = this.store.brandDomains
            .filter(domain => domain.brandSlug === brand.slug)
            .map(domain => ({
                ...domain,
                isApex: isApexDomain(domain.domain),
                verificationName: verificationRecordName(domain.domain),
                pagesStatus:
                    domain.status === 'pending_ownership' ? 'pending' : 'active',
            }));

        const workspaceDomains: WorkspaceDomainOption[] = this.store.workspaceDomains
            .filter(domain => domain.tenantId === brand.tenantId)
            .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
            .map(domain => ({
                domain: domain.zone,
                isDefault: domain.isDefault,
                status: domain.status,
                importStatus: domain.importStatus,
                usable: isUsableWorkspaceDomain(domain),
            }));

        return {
            brand: this.toBrandView(brand, actor),
            domains,
            workspaceDomains,
        };
    }

    getWorkspaceDomains(actor: Actor | null): WorkspaceDomainView[] {
        const tenantId = actor?.tenantId ?? DEMO_TENANT_ID;
        return this.store.workspaceDomains
            .filter(domain => domain.tenantId === tenantId)
            .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
            .map(domain => this.toWorkspaceDomainView(domain));
    }

    async allocateWorkspaceSubdomain(
        actor: Actor | null,
        slug: string,
        workspaceDomainInput: string
    ): Promise<AllocationResult> {
        const user = this.requireActor(actor);
        const workspaceDomain = assertBrandDomain(workspaceDomainInput);
        const host = workspaceSubdomain(slug, workspaceDomain);

        return this.store.withHostLock(host, async () => {
            const brand = this.assertCanManageBrand(user, slug);
            return this.allocateLocked(user, brand, workspaceDomain, host);
        });
    }

    private async allocateLocked(
        actor: Actor,
        brand: Brand,
        workspaceDomain: string,
        host: string
    ): Promise<AllocationResult> {
        const tenantDomain = this.store.workspaceDomains.find(
            domain =>
                domain.zone === workspaceDomain && domain.tenantId === brand.tenantId
        );

        if (!tenantDomain) {
            throw new DomainError(
                `Workspace domain ${workspaceDomain} is not configured for this workspace.`,
                404
            );
        }
        if (!isUsableWorkspaceDomain(tenantDomain)) {
            throw new DomainError(
                `Workspace domain ${workspaceDomain} is not ready. Verify it in Cloudflare and finish importing it before allocating subdomains.`,
                409
            );
        }
        if (this.store.brandDomains.some(domain => domain.domain === host)) {
            throw new DomainError(
                `${host} is already allocated to a brand. Remove the existing allocation before trying again.`,
                409
            );
        }
        if (brand.domains.includes(host)) {
            throw new DomainError(`${host} is already attached to ${brand.brand}.`, 409);
        }

        const token = `demo-verify-${randomUUID()}`;
        let status: BrandDomainStatus = 'pending_ownership';
        let verificationMethod: string | null = null;
        let verifiedAt: string | null = null;
        let warning: string | null = null;

        if (!this.store.cloudflare.available) {
            warning =
                'Cloudflare is unavailable in this demo. The subdomain was saved as pending ownership; restore Cloudflare and verify it.';
        } else {
            const zone = this.provider.findZone(workspaceDomain);
            if (!zone || zone.status !== 'active') {
                warning = `Cloudflare zone ${workspaceDomain} is not active. The subdomain was saved as pending ownership.`;
            } else {
                const records = this.provider.listDnsRecords(zone.id);
                this.assertNoWebConflicts(records, host, workspaceDomain);

                this.ensureManagedRecords(
                    zone.id,
                    host,
                    brand.slug,
                    token,
                    records
                );
                status = 'active';
                verificationMethod = 'managed_zone';
                verifiedAt = new Date().toISOString();
            }
        }

        const domain: BrandDomain = {
            domain: host,
            brandSlug: brand.slug,
            status,
            verificationToken: token,
            verificationMethod,
            verifiedAt,
            zone: workspaceDomain,
            domainSource: 'workspace_subdomain',
            dnsMode: 'managed',
        };

        this.store.brandDomains.push(domain);
        brand.domains.push(host);
        this.store.addAudit({
            actor: actor.email,
            action:
                status === 'active' ? 'domain.allocated' : 'domain.allocation_pending',
            target: host,
            detail: {
                brand: brand.slug,
                workspaceDomain,
                status,
                verificationMethod,
                warning,
            },
        });

        return {
            domain: host,
            verificationToken: status === 'active' ? null : token,
            status,
            verificationMethod,
            verifiedAt,
            verificationWarning: warning,
        };
    }

    async verifyWorkspaceSubdomain(
        actor: Actor | null,
        slug: string,
        rawDomain: string
    ): Promise<VerificationResult> {
        const user = this.requireActor(actor);
        const host = assertBrandDomain(rawDomain);

        return this.store.withHostLock(host, async () => {
            const brand = this.assertCanManageBrand(user, slug);
            const brandDomain = this.store.brandDomains.find(
                domain => domain.domain === host && domain.brandSlug === brand.slug
            );
            if (!brandDomain) {
                throw new DomainError(`No allocation found for ${host} on ${brand.brand}.`, 404);
            }

            if (brandDomain.status !== 'pending_ownership') {
                return {
                    domain: host,
                    status: brandDomain.status,
                    verificationMethod: brandDomain.verificationMethod,
                    verifiedAt: brandDomain.verifiedAt,
                    verificationWarning: null,
                };
            }

            const workspaceDomain = brandDomain.zone;
            if (!workspaceDomain) {
                throw new DomainError(
                    `Cannot verify ${host} because its workspace domain is unknown.`,
                    409
                );
            }
            if (!this.store.cloudflare.available) {
                throw new DomainError(
                    'Cloudflare is unavailable in this demo. Restore it, then verify again.',
                    503
                );
            }

            const zone = this.provider.findZone(workspaceDomain);
            if (!zone || zone.status !== 'active') {
                throw new DomainError(
                    `Cloudflare zone ${workspaceDomain} is not active, so ${host} cannot be verified yet.`,
                    409
                );
            }

            const records = this.provider.listDnsRecords(zone.id);
            this.assertNoWebConflicts(records, host, workspaceDomain);
            this.ensureManagedRecords(
                zone.id,
                host,
                brand.slug,
                brandDomain.verificationToken,
                records
            );

            brandDomain.status = 'active';
            brandDomain.verificationMethod = 'managed_zone';
            brandDomain.verifiedAt = new Date().toISOString();
            brandDomain.zone = workspaceDomain;
            if (!brand.domains.includes(host)) brand.domains.push(host);

            this.store.addAudit({
                actor: user.email,
                action: 'domain.verified',
                target: host,
                detail: {
                    brand: brand.slug,
                    workspaceDomain,
                    verificationMethod: 'managed_zone',
                },
            });

            return {
                domain: host,
                status: brandDomain.status,
                verificationMethod: brandDomain.verificationMethod,
                verifiedAt: brandDomain.verifiedAt,
                verificationWarning: null,
            };
        });
    }

    getAudit(actor: Actor | null): AuditEvent[] {
        this.requireActor(actor);
        return [...this.store.audit].reverse();
    }

    setCloudflareAvailable(actor: Actor | null, available: boolean): DemoState {
        const admin = this.requireAdmin(actor);
        this.store.cloudflare.available = available;
        this.store.addAudit({
            actor: admin.email,
            action: available ? 'demo.cloudflare_enabled' : 'demo.cloudflare_disabled',
            target: 'demo',
            detail: { available },
        });
        return this.getDemoState();
    }

    resetDemo(actor: Actor | null): DemoState {
        const admin = this.requireAdmin(actor);
        this.store.reset();
        this.store.addAudit({
            actor: admin.email,
            action: 'demo.reset',
            target: 'demo',
            detail: {},
        });
        return this.getDemoState();
    }

    private assertNoWebConflicts(
        records: FakeDnsRecord[],
        host: string,
        workspaceDomain: string
    ): void {
        const conflicts = findWebDnsConflicts(records, host, workspaceDomain);
        if (conflicts.length === 0) return;

        const described = conflicts.map(record => `${record.type} ${record.name}`).join(', ');
        throw new DomainError(
            `${host} already has DNS records (${described}) in Cloudflare. Remove or change them before allocating this subdomain.`,
            409
        );
    }

    private ensureManagedRecords(
        zoneId: string,
        host: string,
        brandSlug: string,
        token: string,
        existingRecords: FakeDnsRecord[]
    ): void {
        const txtName = verificationRecordName(host);
        const hasVerificationTxt = existingRecords.some(
            record =>
                record.type.toUpperCase() === 'TXT' &&
                record.name.toLowerCase() === txtName.toLowerCase() &&
                record.content === token
        );
        if (!hasVerificationTxt) {
            this.provider.createDnsRecord(zoneId, {
                name: txtName,
                type: 'TXT',
                content: token,
                proxied: false,
            });
        }

        this.provider.createDnsRecord(zoneId, {
            name: host,
            type: 'CNAME',
            content: pagesCnameTarget(brandSlug),
            proxied: true,
        });
    }

    private toBrandView(brand: Brand, actor: Actor | null): BrandView {
        return {
            slug: brand.slug,
            brand: brand.brand,
            ownerName: brand.ownerName,
            isExample: brand.isExample,
            domains: [...brand.domains],
            ownedByYou: actor ? actor.id === brand.ownerUserId : false,
        };
    }

    private toWorkspaceDomainView(domain: WorkspaceDomain): WorkspaceDomainView {
        const allocations: WorkspaceDomainAllocation[] = this.store.brandDomains
            .filter(
                brandDomain =>
                    brandDomain.zone === domain.zone ||
                    brandDomain.domain.endsWith(`.${domain.zone}`)
            )
            .map(brandDomain => {
                const brand = this.store.brands.find(
                    item => item.slug === brandDomain.brandSlug
                );
                return {
                    domain: brandDomain.domain,
                    brandSlug: brandDomain.brandSlug,
                    brand: brand?.brand ?? brandDomain.brandSlug,
                    status: brandDomain.status,
                    verificationMethod: brandDomain.verificationMethod,
                    verifiedAt: brandDomain.verifiedAt,
                };
            });

        return {
            ...domain,
            verified: domain.verificationStatus === 'verified',
            usable: isUsableWorkspaceDomain(domain),
            allocations,
        };
    }

    private findBrandForRead(actor: Actor | null, slug: string): Brand {
        const brand = this.store.brands.find(item => item.slug === slug);
        if (!brand || (actor && actor.tenantId !== brand.tenantId)) {
            throw new DomainError(`Brand ${slug} was not found.`, 404);
        }
        return brand;
    }

    private assertCanManageBrand(actor: Actor, slug: string): Brand {
        const brand = this.findBrandForRead(actor, slug);
        if (actor.role !== 'workspace_admin' && actor.id !== brand.ownerUserId) {
            throw new DomainError(
                `You do not have permission to manage domains for ${brand.brand}.`,
                403
            );
        }
        return brand;
    }

    private requireActor(actor: Actor | null): Actor {
        if (!actor) {
            throw new DomainError(
                'Sign in as the demo owner or admin to make changes.',
                401
            );
        }
        return actor;
    }

    private requireAdmin(actor: Actor | null): Actor {
        const user = this.requireActor(actor);
        if (user.role !== 'workspace_admin') {
            throw new DomainError('Only the workspace admin can use this demo control.', 403);
        }
        return user;
    }
}
