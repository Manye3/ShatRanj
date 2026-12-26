const MOCK_CHAT = {
  vishy: "A beautiful game unfolds move by move. Let's enjoy the journey together, my friend.",
  pragg: "Oh, this is getting interesting! I think there's a nice tactic here.",
  gukesh: 'Interesting position.',
  vidit: "Chat, did you see that move?! That's content right there!",
  magnus: "Interesting… but I've seen better.",
  hikaru: 'Chat, is that a blunder? Takes takes takes, easy game.',
  beth: 'You play well... for an amateur. But this game is far from over.',
  danny: "Oooh, you didn't see that coming, did you? Five bucks says you can't handle what's next!",
  coach: 'Good developing move! Notice how this helps control the center and connects your pieces.',
  bob: "Wait, the horsey moves in an L, right? I meant to do that... I think.",
  kasparov: "You cannot survive this pressure. This is what real chess looks like.",
  tal: "The pieces are begging me to sacrifice them. Let the magic begin!",
  fischer: "That move is simply wrong. Chess demands precision — not guesses.",
  gotham: "AND THERE IT IS! Ladies and gentlemen, we have a GAME!",
  samay: "Bhai ye kya ho gaya?! Content content content!",
  uncle: "That move is from my secret playbook. Back in my day, we played REAL chess.",
};

/**
 * Generate a mock chat message that matches the persona style.
 */
function getMockChat(personalityId, gameContext) {
  if (gameContext?.event === 'game_start') {
    return personalityId === 'coach'
      ? 'Ready to practice? Look for a way to control the center and develop your pieces.'
      : 'Good luck! Let’s play.';
  }
  const base = MOCK_CHAT[personalityId] || 'Good move! Let me think about my response.';
  if (gameContext && ['game_over','player_wins','ai_wins'].includes(gameContext.event)) {
    const endings = {
      vishy: 'What a beautiful game. It was a pleasure playing with you.',
      pragg: 'Great game! That was really fun!',
      gukesh: 'Good game.',
      vidit: 'GG chat! Don\'t forget to like and subscribe!',
      magnus: 'Well played. Not many people make it this far against me.',
      hikaru: 'GG! Easy clap. Chat, was that clean or what?',
      beth: 'A fair contest. Until next time.',
      danny: 'Good game, good game! Double or nothing next round?',
      coach: 'Well played! Let\'s review the key moments from this game.',
      bob: 'Wait, it\'s over? Did I win? ...Oh. Well, that was fun anyway!',
      kasparov: 'The board speaks for itself. That was domination.',
      tal: 'What a beautiful chaos that was! Every sacrifice was worth it.',
      fischer: 'The result was inevitable from the opening. Precision always wins.',
      gotham: 'WHAT A GAME! If you enjoyed this, smash that like button!',
      samay: 'Bhai... GG. Blame the internet lag, not me.',
      uncle: 'I let you win that one. Next time I won\'t go easy on you.',
    };
    return endings[personalityId] || 'Good game!';
  }
  return base;
}

module.exports = { getMockChat };
