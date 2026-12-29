import { describe, expect, it } from 'vitest';
import { isCrewMember, isDeletedMember, isRobotMember } from './index.js';

/** Who is a robot, and which of the two kinds, is read off the username (D-610, D-658). */
describe('the usernames of the robots', () => {
  it('label the crew as robots, and tell them from the twelve', () => {
    for (const name of [
      'agent-crew-rabona',
      'agent-crew-naghsh-e-jahan',
      'agent-crew-gone-1a2b3c4d',
    ])
      expect([name, isRobotMember(name), isCrewMember(name)]).toEqual([name, true, true]);
    for (const name of ['agent-form', 'agent-fresh-legs', 'agent-crewel'])
      expect([name, isRobotMember(name), isCrewMember(name)]).toEqual([name, true, false]);
  });

  it('are nobody else’s', () => {
    for (const name of [
      'agent_crew_x',
      'agentcrew',
      'crew-x',
      'agent-crew-',
      'Agent-Crew-X',
      'xagent-crew-x',
    ])
      expect([name, isCrewMember(name)]).toEqual([name, false]);
    expect(isDeletedMember('agent-crew-gone-1a2b3c4d')).toBe(false);
  });
});
