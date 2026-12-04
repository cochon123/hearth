/** Pictures hung in the walkthrough. One shared atlas, public domain, CC0 from the Art Institute of Chicago. */
export interface WallArt {
  id: string;
  title: string;
  artist: string;
  year: string;
  museum: string;
  sourceUrl: string;
  licence: string;
  /** Width divided by height of the painting itself. */
  aspect: number;
  /** Atlas cell, v up: the bottom of the painting is v0. */
  u0: number; v0: number; u1: number; v1: number;
}

export const ART_ATLAS = { width: 2048, height: 2855 };

export const WALL_ART: readonly WallArt[] = [
  { id: "14561", title: "The Vase of Tulips", artist: "Paul Cezanne", year: "c. 1890", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/14561", licence: "CC0", aspect: 0.704688, u0: 0.003906, v0: 0.773030, u1: 0.224121, v1: 0.997198 },
  { id: "110982", title: "Still Life with Flowers", artist: "Odilon Redon", year: "1905", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/110982", licence: "CC0", aspect: 0.684375, u0: 0.228027, v0: 0.773030, u1: 0.441895, v1: 0.997198 },
  { id: "18366", title: "Oumayagashi, from the series \"One Hundred Famous Views of Edo (Meisho Edo hyakkei)\"", artist: "Utagawa Hiroshige 歌川 広重", year: "1857", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/18366", licence: "CC0", aspect: 0.676562, u0: 0.445801, v0: 0.773030, u1: 0.657227, v1: 0.997198 },
  { id: "13192", title: "Asakusa Rice Fields and Torinomachi Festival (Asakusa tanbo Torinomachi mode), from the series \"One Hundred Famous Views of Edo (Meisho Edo hyakkei)\"", artist: "Utagawa Hiroshige 歌川 広重", year: "1857", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/13192", licence: "CC0", aspect: 0.687500, u0: 0.661133, v0: 0.773030, u1: 0.875977, v1: 0.997198 },
  { id: "13154", title: "Bingo Province: Kannon Temple at Abuto (Bingo, Abuto, Kannondo), from the series \"Famous Places in the Sixty-odd Provinces (Rokujuyoshu meisho zue)\"", artist: "Utagawa Hiroshige 歌川 広重", year: "1853", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/13154", licence: "CC0", aspect: 0.679688, u0: 0.003906, v0: 0.546060, u1: 0.216309, v1: 0.770228 },
  { id: "21202", title: "Cranes in an Iris Pond at Sunrise", artist: "Attributed to Isoda Koryusai", year: "c. 1774", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/21202", licence: "CC0", aspect: 0.748437, u0: 0.220215, v0: 0.546060, u1: 0.454102, v1: 0.770228 },
  { id: "77360", title: "Crane, Bamboo and Iris", artist: "Isoda Koryusai", year: "c. 1775", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/77360", licence: "CC0", aspect: 0.760938, u0: 0.458008, v0: 0.546060, u1: 0.695801, v1: 0.770228 },
  { id: "16564", title: "Branch of the Seine near Giverny (Mist)", artist: "Claude Monet", year: "1897", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/16564", licence: "CC0", aspect: 1.030596, u0: 0.003906, v0: 0.325744, u1: 0.316406, v1: 0.543257 },
  { id: "16568", title: "Water Lilies", artist: "Claude Monet", year: "1906", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/16568", licence: "CC0", aspect: 1.042345, u0: 0.320312, v0: 0.328196, u1: 0.632812, v1: 0.543257 },
  { id: "8987", title: "Painting with Green Center", artist: "Vasily Kandinsky", year: "1913", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/8987", licence: "CC0", aspect: 1.073826, u0: 0.636719, v0: 0.334501, u1: 0.949219, v1: 0.543257 },
  { id: "16487", title: "The Bay of Marseille, Seen from L'Estaque", artist: "Paul Cezanne", year: "c. 1885", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/16487", licence: "CC0", aspect: 1.247563, u0: 0.003906, v0: 0.143257, u1: 0.316406, v1: 0.322942 },
  { id: "111436", title: "The Basket of Apples", artist: "Paul Cezanne", year: "c. 1893", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/111436", licence: "CC0", aspect: 1.252446, u0: 0.320312, v0: 0.143958, u1: 0.632812, v1: 0.322942 },
  { id: "64715", title: "After a Summer Shower", artist: "George Inness", year: "1894", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/64715", licence: "CC0", aspect: 1.316872, u0: 0.636719, v0: 0.152715, u1: 0.949219, v1: 0.322942 },
  { id: "21682", title: "Still Life", artist: "Pieter Claesz", year: "c. 1625", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/21682", licence: "CC0", aspect: 1.628499, u0: 0.003906, v0: 0.002802, u1: 0.316406, v1: 0.140455 },
  { id: "877", title: "Landscape", artist: "Jean-Baptiste-Camille Corot", year: "1865/70", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/877", licence: "CC0", aspect: 1.671018, u0: 0.320312, v0: 0.006305, u1: 0.632812, v1: 0.140455 },
  { id: "64818", title: "Stacks of Wheat (End of Summer)", artist: "Claude Monet", year: "1890–91", museum: "Art Institute of Chicago", sourceUrl: "https://www.artic.edu/artworks/64818", licence: "CC0", aspect: 1.693122, u0: 0.636719, v0: 0.008056, u1: 0.949219, v1: 0.140455 },
];

