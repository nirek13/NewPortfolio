export interface Book {
  id: string;
  title: string;
  author: string;
  cover: string;
  /** short label printed on the spine */
  spineLabel: string;
  /** spine colour, sampled from the cover in public/books */
  spine: string;
  /** colour of the type on the spine */
  ink: string;
  /** relative height of the edition, 1 = the tallest on the shelf */
  height: number;
  /** spine width in px at full size, roughly the edition's thickness */
  thickness: number;
  /** cover width / height, from the cover image */
  aspect: number;
  /** cloth-bound hardcover (gets a woven texture) or paperback */
  binding: 'cloth' | 'paper';
}

export const BOOKS: Book[] = [
  {
    id: 'zero-to-one',
    title: 'Zero to One',
    author: 'Peter Thiel',
    cover: '/books/zero-to-one.png',
    spineLabel: 'Zero to One',
    spine: '#5f8fb7',
    ink: '#0f1720',
    height: 0.9,
    thickness: 30,
    aspect: 682 / 1024,
    binding: 'cloth',
  },
  {
    id: 'steve-jobs',
    title: 'Steve Jobs',
    author: 'Walter Isaacson',
    cover: '/books/steve-jobs.png',
    spineLabel: 'Steve Jobs',
    spine: '#ecebe7',
    ink: '#141414',
    height: 1,
    thickness: 50,
    aspect: 672 / 1024,
    binding: 'cloth',
  },
  {
    id: 'benjamin-franklin',
    title: 'Benjamin Franklin',
    author: 'Walter Isaacson',
    cover: '/books/benjamin-franklin.png',
    spineLabel: 'Franklin',
    spine: '#21386a',
    ink: '#eadcbc',
    height: 0.97,
    thickness: 44,
    aspect: 660 / 1000,
    binding: 'cloth',
  },
  {
    id: 'moneyball',
    title: 'Moneyball',
    author: 'Michael Lewis',
    cover: '/books/moneyball.png',
    spineLabel: 'Moneyball',
    spine: '#e8eeea',
    ink: '#c3262c',
    height: 0.84,
    thickness: 28,
    aspect: 657 / 1000,
    binding: 'paper',
  },
  {
    id: 'devils',
    title: 'Devils',
    author: 'Fyodor Dostoevsky',
    cover: '/books/devils.png',
    spineLabel: 'Devils',
    spine: '#c0432d',
    ink: '#f4e8cc',
    height: 0.86,
    thickness: 40,
    aspect: 646 / 1000,
    binding: 'paper',
  },
  {
    id: 'dream-ridiculous-man',
    title: 'The Dream of a Ridiculous Man',
    author: 'Fyodor Dostoyevsky',
    cover: '/books/dream-ridiculous-man.png',
    spineLabel: 'Dream',
    spine: '#2b2a22',
    ink: '#ebe6d6',
    height: 0.8,
    thickness: 24,
    aspect: 680 / 1000,
    binding: 'paper',
  },
  {
    id: 'confessions',
    title: 'Confessions',
    author: 'Saint Augustine',
    cover: '/books/confessions.png',
    spineLabel: 'Confessions',
    spine: '#151515',
    ink: '#f1eee6',
    height: 0.88,
    thickness: 32,
    aspect: 652 / 1000,
    binding: 'paper',
  },
];
