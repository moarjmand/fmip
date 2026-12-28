import { describe, expect, it } from 'vitest';
import { FAULTS_IN_A_ROW, ItemFaults } from './item-faults';

const written = async () => true;
const failing = (message: string) => async (): Promise<boolean> => {
  throw new Error(message);
};

describe('the items a news run could not write (T-2396)', () => {
  it('goes on past one, and says how many and the first reason', async () => {
    const said: string[] = [];
    const faults = new ItemFaults((reason) => said.push(reason));
    expect(await faults.guard(written)).toBe(true);
    expect(await faults.guard(failing('no space left on device'))).toBe(false);
    expect(await faults.guard(async () => false)).toBe(false);
    expect(await faults.guard(failing('x'.repeat(900)))).toBe(false);
    expect(faults.sentence(4)).toBe(
      '2 item(s) could not be written; the first: no space left on device',
    );
    expect(said.map((s) => s.length)).toEqual([23, 300]);
  });

  it('says nothing of a clean run', async () => {
    const faults = new ItemFaults();
    await faults.guard(written);
    expect(faults.sentence(1)).toBeNull();
    expect(new ItemFaults().sentence(0)).toBeNull();
  });

  it('ends the run when every item failed, or several in a row did', async () => {
    const all = new ItemFaults();
    await all.guard(failing('refused'));
    await all.guard(failing('refused again'));
    expect(() => all.sentence(2)).toThrow('refused');

    const row = new ItemFaults();
    await row.guard(written);
    for (let i = 1; i < FAULTS_IN_A_ROW; i += 1) await row.guard(failing(`down ${i}`));
    await expect(row.guard(failing('down for good'))).rejects.toThrow('down for good');
  });

  it('counts a row afresh after an item that was written', async () => {
    const faults = new ItemFaults();
    for (let i = 0; i < 3 * FAULTS_IN_A_ROW; i += 1) {
      await faults.guard(i % FAULTS_IN_A_ROW === 0 ? written : failing('one'));
    }
    expect(faults.sentence(3 * FAULTS_IN_A_ROW)).toContain('12 item(s)');
  });
});
