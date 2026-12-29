/**
 * How many are in a group `g`, in two numbers (T-2446, D-658): the people, whom
 * the directory is ordered by, and the robots beside them. One expression for
 * the lists that show a group's size, so none of them counts a robot as a
 * member (rule 6).
 */
export const GROUP_SIZE_SQL = `(SELECT count(*)::int FROM group_member gm JOIN person_account pa ON pa.id = gm.user_id
           WHERE gm.group_id = g.id) AS member_count,
         (SELECT count(*)::int FROM group_member gm JOIN user_account ua ON ua.id = gm.user_id
           WHERE gm.group_id = g.id AND ua.kind <> 'person') AS robot_count`;

export interface GroupSize {
  member_count: number;
  robot_count: number;
}
