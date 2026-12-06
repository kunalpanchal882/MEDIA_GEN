import { keepHandEdits, posterColumns } from './poster-fields.js';

const extraction = {
  poster_type: 'festival_greeting',
  category: 'festival',
  occasion: 'Ganesh Chaturthi',
  languages: ['Marathi', 'english'],
  party: 'भाजप',
  state: 'महाराष्ट्र',
  mood: 'festive',
  style: 'bright saffron',
  aspect_ratio: '4:5' as const,
  keywords: ['Ganesh', 'ganesh', ' festival ', ''],
  summary: 'A Ganesh Chaturthi greeting.',
  colours: [],
  background: 'temple',
  layout: 'leader right',
  people: [
    {
      role: 'main_subject' as const,
      shot: '',
      position: '',
      size: '',
      treatment: '',
      attire: '',
      box: [0, 0, 1, 1],
    },
    {
      role: 'deity' as const,
      shot: '',
      position: '',
      size: '',
      treatment: '',
      attire: '',
      box: [0, 0, 1, 1],
    },
  ],
  text_blocks: [
    {
      role: 'greeting' as const,
      content: 'x',
      position: '',
      style: '',
      specific_to_original: false,
      box: [0, 0, 1, 1],
    },
  ],
  leader_spots: [
    { position: 'top', shape: 'round', count: 3, box: [0, 0, 1, 1] },
    { position: 'bottom', shape: 'round', count: 2, box: [0, 0, 1, 1] },
  ],
  logos: [
    {
      description: 'designer',
      owner: 'designer_or_company' as const,
      position: '',
      box: [0, 0, 1, 1],
    },
    {
      description: 'lotus',
      owner: 'party' as const,
      position: '',
      box: [0, 0, 1, 1],
    },
  ],
  remove: [],
};

describe('posterColumns', () => {
  it('reads the searchable columns from an extraction', () => {
    expect(posterColumns(extraction)).toEqual({
      category: 'Festive',
      posterType: 'festival_greeting',
      occasion: 'Ganesh Chaturthi',
      languages: ['marathi', 'english'],
      aspectRatio: '4:5',
      party: 'BJP',
      state: 'Maharashtra',
      keywords: ['ganesh', 'festival'],
      summary: 'A Ganesh Chaturthi greeting.',
      mood: 'festive',
      style: 'bright saffron',
      peopleCount: 2,
      textBlockCount: 1,
      leaderSpotCount: 5,
      hasPartyLogo: true,
    });
  });

  it('leaves party, state and category empty when the poster does not make them clear', () => {
    const columns = posterColumns({
      ...extraction,
      party: null,
      state: null,
      category: null,
      logos: [],
    });
    expect(columns.party).toBeNull();
    expect(columns.state).toBeNull();
    expect(columns.category).toBeNull();
    expect(columns.hasPartyLogo).toBe(false);
  });
});

describe('keepHandEdits', () => {
  it('keeps what was set by hand and takes the rest from the extraction', () => {
    const current = {
      party: 'INC',
      state: null,
      category: 'Jayanti',
      partyEdited: true,
      stateEdited: false,
      categoryEdited: true,
    };
    expect(
      keepHandEdits(
        { party: 'BJP', state: 'Goa', category: 'Festive' },
        current,
      ),
    ).toEqual({ party: 'INC', state: 'Goa', category: 'Jayanti' });
  });

  it('keeps a value cleared by hand', () => {
    const current = {
      party: null,
      state: null,
      category: null,
      partyEdited: true,
      stateEdited: true,
      categoryEdited: true,
    };
    expect(
      keepHandEdits(
        { party: 'BJP', state: 'Goa', category: 'Birthday' },
        current,
      ),
    ).toEqual({ party: null, state: null, category: null });
  });
});
