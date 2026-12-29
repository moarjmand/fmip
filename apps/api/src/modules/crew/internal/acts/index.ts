import type { Doer } from '../moment';
import type { ActName } from '../plan';
import { editProfile, follow, followMember, saveStory } from './follow';
import {
  createGroup,
  createPoll,
  groupMessage,
  inviteToGroup,
  joinGroup,
  openThread,
  votePoll,
} from './groups';
import { changePrediction, predict } from './predict';
import { answerRequests, directMessage, friendRequest } from './private';
import {
  readHome,
  readMatch,
  readNotifications,
  readPlayer,
  readStory,
  readTable,
  readTeam,
  search,
} from './read';
import { postPanel, reactPanel, replyPanel, writeAnalysis } from './talk';

/** How each act is done. */
export const DOERS: Record<ActName, Doer> = {
  read_home: readHome,
  read_match: readMatch,
  read_story: readStory,
  read_table: readTable,
  read_team: readTeam,
  read_player: readPlayer,
  read_notifications: readNotifications,
  search,
  follow,
  follow_member: followMember,
  save_story: saveStory,
  edit_profile: editProfile,
  predict,
  change_prediction: changePrediction,
  post_panel: postPanel,
  reply_panel: replyPanel,
  react_panel: reactPanel,
  write_analysis: writeAnalysis,
  friend_request: friendRequest,
  answer_requests: answerRequests,
  direct_message: directMessage,
  create_group: createGroup,
  join_group: joinGroup,
  invite_to_group: inviteToGroup,
  group_message: groupMessage,
  open_thread: openThread,
  create_poll: createPoll,
  vote_poll: votePoll,
};
