import type { BookChapter, BookInput, BookPhoto, Passage } from '@storybook/shared';
import busStand from './art/bus-stand.svg';
import carton from './art/carton.svg';
import corridor from './art/corridor.svg';
import kettle from './art/kettle.svg';
import roof from './art/roof.svg';
import sundayCall from './art/sunday-call.svg';

/**
 * The public sample. A made-up story with made-up people, and our own drawings in place of photos, so nothing
 * here ever comes from a customer. It ships with the web app and touches no database (CLAUDE.md rule 4).
 */
export const SAMPLE_NOTICE = 'Sample story, not real people. Drawings stand in for photos.';

const drawing = (assetId: string, src: string, caption: string): BookPhoto => ({
  assetId,
  src,
  caption,
  widthPx: 1600,
  heightPx: 1200,
});

const chapter = (
  button: number,
  title: string,
  photo: BookPhoto,
  texts: (string | [Passage['kind'], string])[],
): BookChapter => ({
  button,
  title,
  photos: [photo],
  passages: texts.map((t, i) => ({
    id: `s${button}-${i + 1}`,
    kind: typeof t === 'string' ? 'narration' : t[0],
    text: typeof t === 'string' ? t : t[1],
    claimIds: [],
  })),
});

export const sampleBook: BookInput = {
  title: 'Block C, 2019',
  subtitle: 'Five people, one corridor and a kettle',
  chapters: [
    chapter(1, 'The kettle', drawing('kettle', kettle, 'The kettle, on the corridor windowsill.'), [
      'Arjun says it was August 2019. Meera says September. They agree about the kettle.',
      'Meera knocked on his door in Block C and asked to borrow it. They had never spoken before. He handed it over without asking her name, then wondered all evening whether he would get it back.',
      'She brought it back the next morning with tea already in it.',
      [
        'remembered_quote',
        '“It was terrible tea,” Arjun says. “Uski chai was terrible, yaar. I had two cups.”',
      ],
      'By October the kettle had left his room for good. It lived on the corridor windowsill, next to a steel tin for coins that nobody ever counted.',
    ]),
    chapter(
      2,
      'Corridor rules',
      drawing('corridor', corridor, 'Second floor, Block C. One light on.'),
      [
        'Nobody wrote down the rules of the second floor. Everyone remembers a different list.',
        'Farhan’s had three: no alarms before seven, no phone calls on speaker, and whoever finished the noodles washed the pan. Isha remembers only the last one, because she broke it most.',
        [
          'remembered_quote',
          '“The light under Meera’s door was the real rule,” Tenzin says. “If it was on, you could knock.”',
        ],
        'It was usually on.',
      ],
    ),
    chapter(
      3,
      'Lonavala, twice',
      drawing('bus-stand', busStand, 'The bus stand, Lonavala. Morning.'),
      [
        'They went to Lonavala in September 2019. The plan was one day.',
        'The last bus back left at nine. They know this because they watched it leave. Isha had the time wrong, and says so herself.',
        'They slept on the chairs at the bus stand, five in a row, with one blanket between them. Arjun took a picture before anyone else woke up.',
        [
          'remembered_quote',
          '“I was angry for about ten minutes,” Farhan says. “Then Tenzin bought everyone vada pav.”',
        ],
        'In January they went again, to do it properly. They missed the same bus.',
      ],
    ),
    chapter(4, 'The roof', drawing('roof', roof, 'The roof, the night before results.'), [
      'The door to the roof had a lock, and the lock had been broken since before any of them arrived.',
      'They went up the night before results, every semester. Tenzin brought the blanket. Isha brought a speaker that ran out of battery within the hour, every time.',
      [
        'remembered_quote',
        '“We never talked about the results,” Meera says. “We talked about what we would eat if we passed.”',
      ],
      'Between them they failed one paper. Which paper, and whose, they asked to keep out of this book.',
    ]),
    chapter(5, 'Sundays at nine', drawing('sunday-call', sundayCall, 'Sunday, nine o’clock.'), [
      'In March 2020 the hostel emptied in two days. None of them remembers saying goodbye. They thought they were leaving for two weeks.',
      'Farhan left a pair of shoes under his bed. Meera left the kettle.',
      'After that there was a call every Sunday at nine. It moved to ten when Isha started work, and then to whenever Tenzin had signal.',
      [
        'remembered_quote',
        '“Some Sundays nobody had any news,” Arjun says. “We stayed on anyway.”',
      ],
    ]),
    chapter(
      6,
      'Block C, again',
      drawing('carton', carton, 'One carton, from the warden’s office.'),
      [
        'They came back in July 2023 to collect their certificates. The corridor had been painted. The windowsill was empty.',
        'The warden had kept a carton of things people left behind. Farhan’s shoes were not in it. The kettle was.',
        'Meera has it now. Arjun says that is only because she never gave it back.',
        ['remembered_quote', '“I gave it back the next morning,” Meera says. “With tea in it.”'],
      ],
    ),
  ],
};
