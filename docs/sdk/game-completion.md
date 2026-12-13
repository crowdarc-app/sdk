# Catalog game completion checklist

Use this checklist for a game intended for the CrowdArc catalog. The SDK is in preview and
public submissions are closed. You can prepare a game, test its rules and produce review
material here. Website and Studio checks require access to an integrated build.

Keep the game open until the team has reviewed the same revision of the game, its translations,
its playable demo and both pieces of catalog media. Mark unavailable checks as pending. Report
production availability separately.

## Test the game

- [ ] Run `pnpm check` from the SDK root and the tests for your game. Run a full simulated
      match with the [simulator](testing.md). The starter example runs with
      `pnpm --filter @games/starter sim`. Cover the [game rules](rules.md), including fair play
      with gifts disabled.
- [ ] Follow the first tap or chat message through to visible feedback. Try a short burst of
      inputs. Verify each accepted action counts once, including after redelivery. For games that
      wait for entrants, check that an empty room stays idle. Reconnect during play and after
      the result. Check the winner, ties and the next round.
- [ ] Show the number playing and more than three competitors together. Explain selection
      and overflow when space is limited. Test the last place and the next entrant. With
      `playerCapacity`, admission and visible slots are independent. Verify that a player out of
      view can win and that changing graphics settings preserves scores and players.
- [ ] For new CrowdArc originals, use a [3D stage](3d.md) unless the brief explicitly allows
      2D. Check model depth, lighting, animation and camera movement during play. Retain the
      checked scene. Exercise the fallback for Universal games. For a GPU requirement, test
      refusal on unsupported hardware and a complete moving round on supported hardware.
      Inspect the actual broadcast, practice and replay for stutter, clipping and distracting
      effects. Include the score change and the result in the recording.

## Provide English and Romanian copy

- [ ] Supply both languages for the game name, description, instructions, command descriptions,
      status messages and result. For each [setting](api-reference.md), check the group, label,
      help, units, placeholders, options, presets, toggle text and any nested gift action or amount.
      Include both the name of the gift group and the individual action and explanation.
- [ ] Keep program identifiers stable across languages. Record the original label and its
      translation together. An accepted chat alias and the description shown to the creator
      serve different purposes. For example, a command with ID `join` can accept `intra`.
      Its label can be “Join the race” in English and “Intră în cursă” in Romanian. The
      [chat example](../../tests/sdk-docs/examples/chat-commands.ts) shows how aliases work.
- [ ] Open settings in each language, edit a command, then try the displayed word in the
      game. Check that the labels fit and that the selected language persists after reconnect.
      Retest every string affected by a copy change.

## Prepare the demo and media

- [ ] Provide a playable round with the same commands, rules and scoring as the game.
      The shared practice controls belong beside or below the stage. Open Settings at 1280,
      480 and 375 CSS pixels in both languages and check the whole stage remains usable.
- [ ] Capture a 4:5 WebP poster of the current playfield. Exclude surrounding browser chrome,
      setup controls, play buttons and unrelated panels. Supply a separate presentation video
      for each new title with the same revision as the poster and demo.
- [ ] Record real gameplay at a distance that shows the competing players and objective
      together. Keep the lanes, gates or race group in view during important moves. Place
      short captions clear of the action. Demonstrate a valid command, its effect and how it
      changes the score. Label simulated matches. Refresh the recording when the map or
      mechanics change.
- [ ] Add original or licensed narration, music and effects. End with “Play now” and omit
      logos. Save a high-resolution master separately. Deliver a 22-second MP4 at 432 × 540,
      30 fps (660 frames), with H.264 video, AAC audio and fast start. Watch the entire clip
      at card size, once muted and once with sound. Check that the words match the action.

## Confirm the integrated experience

- [ ] Verify newest-first placement on the homepage, in the games catalog and in signed-in
      Studio. Check the poster, exact video and selected game in English and Romanian.
      Hover should play the video once. Moving away or reaching the end restores the poster.
      Check the sound control by touch and keyboard. Reduced motion should wait for an
      explicit request.
- [ ] Click the artwork. Check that the game opens directly without a preview pop-up and
      that sign-in or account creation preserves the selection. Play the demo in settings.
- [ ] Record the revision, commands and results, tested languages, devices and widths.
      Attach the poster, presentation and a short gameplay recording. Identify any simulated
      viewers. Resolve review findings and wait for required checks before sign-off. Repeat
      affected checks after edits. After an authorized release, check the published game and
      media on both surfaces before marking them live.
