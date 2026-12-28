import { describe, expect, it } from 'vitest';
import { FAULTS_IN_A_ROW, ItemFaults } from './item-faults';

const written = async () => true;
const failing = (message: string) => async (): Promise<boolean> => {
  throw new Error(message);
};

describe('the items a news run could not write (T-2396)', () => {
  it('goes on past one, and says how many and the first reason', async () => {
    const said: string[] = [];
    const faults = new ItemFaults({
      said: (reason) => said.push(reason),
      clean: (reason) => reason.replace('SECRET', '[key]'),
    });
    expect(await faults.guard(written)).toBe(true);
    expect(await faults.guard(failing('no space left, SECRET'))).toBe(false);
    expect(await faults.guard(async () => false)).toBe(false);
    expect(await faults.guard(failing('x'.repeat(900)))).toBe(false);
    expect(faults.sentence()).toBe(
      '2 item(s) could not be written; the first: no space left, [key]',
    );
    expect(said).toEqual(['no space left, [key]', 'x'.repeat(300)]);
    expect(faults.stopped).toBe(false);
  });

  it('says nothing of a clean run', async () => {
    const faults = new ItemFaults();
    await faults.guard(written);
    expect(faults.sentence()).toBeNull();
    expect(new ItemFaults().sentence()).toBeNull();
  });

  it('is a failed run when every item that was tried failed', async () => {
    const faults = new ItemFaults();
    await faults.guard(failing('refused'));
    await faults.guard(failing('refused again'));
    expect(() => faults.sentence()).toThrow('refused');
  });

  it('stops after several in a row, and keeps what was written before them', async () => {
    const faults = new ItemFaults();
    await faults.guard(written);
    for (let i = 1; i < FAULTS_IN_A_ROW; i += 1) await faults.guard(failing(`down ${i}`));
    expect(faults.stopped).toBe(false);
    await faults.guard(failing('down for good'));
    expect(faults.stopped).toBe(true);
    expect(faults.sentence()).toBe(
      '5 item(s) could not be written, the last 5 in a row, and the run stopped; the first: down 1',
    );
  });

  it('counts a row afresh after an item that did not fail', async () => {
    const faults = new ItemFaults();
    for (let i = 0; i < 3 * FAULTS_IN_A_ROW; i += 1) {
      await faults.guard(i % FAULTS_IN_A_ROW === 0 ? written : failing('one'));
    }
    expect(faults.stopped).toBe(false);
    expect(faults.sentence()).toContain('12 item(s)');
  });
});
