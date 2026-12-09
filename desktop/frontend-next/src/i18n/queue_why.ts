// Why a held queue entry stopped, keyed by the kernel's block code. A code with
// no entry shows the kernel's own diagnostic.
export const BLOCK_WHY: Record<string, string> = {
  steer_unapplied: "kernel.this_guidance_was_not_delivered",
  turn_snapshot_failed: "kernel.the_turn_ended_but_the_2",
  turn_ack_failed: "kernel.the_turn_ended_but_the",
  owner_inactive: "kernel.the_session_that_was_running",
  manifest_salvaged: "kernel.the_queue_record_was_corrupt",
  foreign_images: "kernel.this_entry_was_queued_with",
};

// Why the queue as a whole is paused, keyed by the kernel's pause code. This is
// a different question from the one above: that one asks why an entry stopped,
// this one asks why nothing is being sent.
export const PAUSE_WHY: Record<string, string> = {
  user: "kernel.you_paused_the_queue",
  turn_record: "kernel.the_turn_ended_before_this_was",
  recovered: "kernel.the_queue_was_found_with_leftovers",
  write_authority: "kernel.another_window_is_writing",
  reference_blocked: "kernel.this_entry_waits_for_a_reference",
  session_changed: "kernel.the_session_this_was_written_for",
};
