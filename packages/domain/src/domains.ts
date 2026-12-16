export class DomainError extends Error {
    statusCode: number;

    constructor(message: string, statusCode = 400) {
        super(message);
        this.name = 'DomainError';
        this.statusCode = statusCode;
    }
}

export type DnsRecordLike = {
    name: string;
    type: string;
};

const DOMAIN_PATTERN =
    /^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export function normalizeDomain(raw: string): string {
    return raw.trim().toLowerCase().replace(/\.$/, '');
}

export function assertBrandDomain(raw: string): string {
    const value = normalizeDomain(raw);
    if (!DOMAIN_PATTERN.test(value)) {
        throw new DomainError('Enter a valid domain name, for example shop.example.com', 400);
    }
    return value;
}

export function isApexDomain(domain: string): boolean {
    // The demo uses .test domains. A two-label name is treated as an apex;
    // production uses a public-suffix list for real registrable domains.
    return normalizeDomain(domain).split('.').length <= 2;
}

export function workspaceSubdomain(slug: string, workspaceDomain: string): string {
    return assertBrandDomain(`${slug}.${assertBrandDomain(workspaceDomain)}`);
}

export function verificationRecordName(host: string): string {
    return `_siteforge-verification.${normalizeDomain(host)}`;
}

export function pagesCnameTarget(slug: string): string {
    return `${slug}.pages.dev`;
}

export function normalizeDnsName(name: string): string {
    return name.trim().toLowerCase().replace(/\.$/, '');
}

export function matchesDnsHost(recordName: string, host: string, zoneName: string): boolean {
    const name = normalizeDnsName(recordName);
    const normalizedHost = normalizeDnsName(host);
    const normalizedZone = normalizeDnsName(zoneName);

    return (
        name === normalizedHost ||
        (normalizedHost === normalizedZone && (name === '@' || name === normalizedZone))
    );
}

export function findWebDnsConflicts<T extends DnsRecordLike>(
    records: T[],
    host: string,
    zoneName: string
): T[] {
    return records.filter(record => {
        if (!['A', 'AAAA', 'CNAME'].includes(record.type.toUpperCase())) return false;
        return matchesDnsHost(record.name, host, zoneName);
    });
}

export function isUsableWorkspaceDomain(domain: {
    verificationStatus: string;
    status: string;
    importStatus: string;
}): boolean {
    return (
        domain.verificationStatus === 'verified' &&
        domain.status === 'active' &&
        domain.importStatus === 'imported'
    );
}
