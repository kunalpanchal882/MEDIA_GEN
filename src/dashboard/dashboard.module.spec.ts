import { describe, expect, it } from 'vitest';
import { DashboardController } from './dashboard.module.js';

describe('DashboardController', () => {
  it('serves the dashboard with a tab per UI page, catalog first by default', async () => {
    const html = await new DashboardController().page();
    for (const tab of ['catalog', 'studio', 'playground', 'docs'])
      expect(html).toContain(`data-tab="${tab}"`);
    expect(html).toContain("const DEFAULT = 'catalog'");
  });
});
