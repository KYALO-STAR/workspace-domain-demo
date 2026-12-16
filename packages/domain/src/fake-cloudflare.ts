import { DomainError, normalizeDomain } from './domains.js';

export type FakeZone = {
    id: string;
    name: string;
    status: 'active' | 'pending';
};

export type FakeDnsRecord = {
    id: string;
    zoneId: string;
    name: string;
    type: string;
    content: string;
    proxied: boolean;
};

export type FakeDnsRecordInput = {
    name: string;
    type: string;
    content: string;
    proxied?: boolean;
};

export class FakeCloudflareState {
    available = true;
    zones: FakeZone[] = [];
    records: FakeDnsRecord[] = [];
    private recordCounter = 0;

    constructor() {
        this.reset();
    }

    reset(): void {
        this.available = true;
        this.recordCounter = 0;
        this.zones = [
            { id: 'zone-demo-workspace', name: 'demo-workspace.test', status: 'active' },
            { id: 'zone-pending-workspace', name: 'pending-workspace.test', status: 'pending' },
        ];
        this.records = [];
        this.addSeedRecord({
            name: '_siteforge-verification.existing-shop.demo-workspace.test',
            type: 'TXT',
            content: 'seed-token-existing-shop',
            proxied: false,
        });
        this.addSeedRecord({
            name: 'existing-shop.demo-workspace.test',
            type: 'CNAME',
            content: 'existing-shop.pages.dev',
            proxied: true,
        });
        this.addSeedRecord({
            name: 'blocked-shop.demo-workspace.test',
            type: 'A',
            content: '203.0.113.10',
            proxied: false,
        });
    }

    nextRecordId(): string {
        this.recordCounter += 1;
        return `record-${this.recordCounter}`;
    }

    private addSeedRecord(input: FakeDnsRecordInput): void {
        this.records.push({
            id: this.nextRecordId(),
            zoneId: 'zone-demo-workspace',
            name: input.name,
            type: input.type,
            content: input.content,
            proxied: input.proxied ?? false,
        });
    }
}

export class FakeCloudflareProvider {
    constructor(private readonly state: FakeCloudflareState) {}

    private assertAvailable(): void {
        if (!this.state.available) {
            throw new DomainError('Cloudflare is not configured in this demo.', 503);
        }
    }

    findZone(name: string): FakeZone | null {
        this.assertAvailable();
        const zoneName = normalizeDomain(name);
        return this.state.zones.find(zone => normalizeDomain(zone.name) === zoneName) ?? null;
    }

    listDnsRecords(zoneId: string): FakeDnsRecord[] {
        this.assertAvailable();
        return this.state.records
            .filter(record => record.zoneId === zoneId)
            .map(record => ({ ...record }));
    }

    createDnsRecord(zoneId: string, input: FakeDnsRecordInput): FakeDnsRecord {
        this.assertAvailable();
        const record: FakeDnsRecord = {
            id: this.state.nextRecordId(),
            zoneId,
            name: input.name,
            type: input.type.toUpperCase(),
            content: input.content,
            proxied: input.proxied ?? false,
        };
        this.state.records.push(record);
        return { ...record };
    }

    deleteDnsRecord(zoneId: string, recordId: string): void {
        this.assertAvailable();
        this.state.records = this.state.records.filter(
            record => record.zoneId !== zoneId || record.id !== recordId
        );
    }
}
