import { foldText } from './text';
import type { Painting } from './types';

// The museum data has no style field, so schools and styles come from who painted the work.
// Works by artists not listed here stay unlabeled rather than guessed from how they look.
//
// Adding a museum? Run `yarn styles:missing "<museum>"` and place its artists here.
// Use only school and style names that museums or art historians already use, and place an
// artist only where a source does. Leave out anyone in doubt, and anything that is a subject
// or technique rather than a school (still life, trompe-l'œil, natural history, the American West).
const STYLE_ARTISTS: Record<string, string> = {
  'Dutch Golden Age': `
    Rembrandt van Rijn | Rembrandt | Johannes Vermeer | Frans Hals | Jan Steen | Jan Havicksz. Steen
    Pieter de Hooch | Jacob van Ruisdael | Jacob Isaacksz. van Ruisdael | Salomon van Ruysdael | Jan van Goyen
    Aelbert Cuyp | Benjamin Gerritsz Cuyp | Jacob Gerritsz Cuyp | Meindert Hobbema | Aert van der Neer
    Eglon van der Neer | Philips Wouwerman | Pieter Wouwerman | Willem Kalf | Willem Claesz. Heda | Pieter Claesz
    Abraham van Beyeren | Abraham Hendricksz. van Beyeren | Jan Davidsz. de Heem | Balthasar van der Ast
    Adriaen Coorte | Abraham Mignon | Willem van Aelst | Otto Marseus van Schrieck | Melchior d' Hondecoeter
    Jan Weenix | Jan Baptist Weenix | Gerard ter Borch | Gerard ter Borch (II) | Gerard ter Borch the Younger
    Moses ter Borch | Gerard Dou | Gerrit Dou | Frans van Mieris | Frans van Mieris (I) | Gabriël Metsu
    Nicolaes Maes | Ferdinand Bol | Govert Flinck | Carel Fabritius | Barent Fabritius | Aert de Gelder
    Gerbrand van den Eeckhout | Samuel van Hoogstraten | Willem Drost | Jan Lievens | Pieter Lastman
    Philips Koninck | Jacob Adriaensz. Backer | Bartholomeus van der Helst | Lodewijk van der Helst
    Thomas de Keyser | Nicolaes Eliasz. Pickenoy | Michiel Jansz van Mierevelt | Michiel Jansz. van Mierevelt
    Jan Antonisz van Ravesteyn | Paulus Moreelse | Johannes Cornelisz. Verspronck | Caspar Netscher
    Godfried Schalcken | Jan Mijtens | Jan de Baen | Adriaen Hanneman | Cornelis Jonson van Ceulen (I)
    Wybrand de Geest (I) | Dirck Dircksz. van Santvoort | Abraham van den Tempel | Michiel van Musscher
    Jan Verkolje (I) | Adriaen van Ostade | Isack van Ostade | Isaac van Ostade | Cornelis Dusart
    Jan Miense Molenaer | Judith Leyster | Quiringh Gerritsz. van Brekelenkam | Hendrick Martensz. Sorgh
    Pieter Codde | Anthonie Palamedesz. | Willem Cornelisz. Duyster | Ary de Vois | Domenicus van Tol
    Jan Adriaensz. van Staveren | Dirck Hals | Willem van de Velde (I) | Willem van de Velde (II)
    Willem van de Velde the Younger | Willem van de Velde the Elder | Adriaen van de Velde | Esaias van de Velde
    Ludolf Bakhuysen | Ludolf Bakhuizen | Jan van de Cappelle | Hendrick Jacobsz. Dubbels | Abraham Storck
    Simon de Vlieger | Jan Porcellis | Jan Abrahamsz. Beerstraten | Emanuel de Witte | Pieter Jansz. Saenredam
    Gerard Houckgeest | Hendrick Cornelisz. van Vliet | Dirck van Delen | Jan van der Heyden
    Gerrit Adriaensz. Berckheyde | Job Adriaensz. Berckheyde | Jacob van der Ulft | Jan Wijnants | Paulus Potter
    Karel Dujardin | Nicolaes Pietersz. Berchem | Nicolaes Pietersz Berchem | Nicolaes Berchem | Jan Both
    Jan Asselijn | Adam Pijnacker | Willem Romeyn | Willem de Heusch | Willem Schellinks | Johannes Lingelbach
    Jan Hackaert | Cornelis van Poelenburch | Bartholomeus Breenbergh | Herman Saftleven | Cornelis Saftleven
    Allaert van Everdingen | Caesar Boëtius van Everdingen | Roelant Roghman | Frans Jansz Post | Hercules Segers
    Hendrick Avercamp | Adriaen Pietersz. van de Venne | Joost Cornelisz. Droochsloot | Pauwels van Hillegaert
    Adam Willaerts | Hendrick Cornelisz. Vroom | Pieter de Molijn | Jan van Huchtenburg | Dirck van Bergen
    Egbert Lievensz. van der Poel | Abraham Daniëlsz. Hondius | Jacob van Campen | Jan de Bray | Salomon de Bray
    Jan Vermeer van Haarlem | Jan Willemsz Lapp | Thomas Wijck | Jan van Haensbergen | Emanuel Murant
    Willem de Poorter | Jan Jansz. van de Velde (III) | Simon Luttichuys | Rachel Ruysch | Jacob van Loo
    Jacob van der Does (I) | Wallerant Vaillant | David Bailly | Ludolf de Jongh | Pieter Symonsz. Potter
    Werner van den Valckert | Cornelis van der Voort | Jan Albertsz. Rotius | Herman Meynderts Doncker
    Cornelis Lelienbergh | Cornelis Engelsz. | Jan van Noordt | Pieter van Anraedt | Barend Graat | Jan van Huysum
    Roelant Savery | David Vinckboons (I) | Gerard de Lairesse | Johannes Glauber | Adriaen van der Werff
    Pieter Dubordieu | Abraham de Vries | Govaert Flinck | Godefridus Schalcken | Jan Josefsz van Goyen
    Abraham van Beijeren | Allart van Everdingen | Pieter Molijn | Adam Pynacker | Cornelis Jonson van Ceulen
    Johan van Haensbergen | Hendrick van Vliet | Jan van Huchtenburgh | Pieter Saenredam | Caesar van Everdingen
    Hendrik Cornelisz. Vroom | Jan Anthonisz. van Ravesteyn | Dirck Dircksz. Santvoort | Abraham Hondius
    Jan van (1641-1680) Kessel`,
  'Utrecht Caravaggism': `
    Gerard van Honthorst | Hendrick ter Brugghen | Dirck van Baburen | Jan van Bijlert | Matthias Stom
    Gerrit van Honthorst`,
  'Flemish Baroque': `
    Peter Paul Rubens | Anthony van Dyck | Jacob Jordaens (I) | Jacob Jordaens | Frans Snyders | David Teniers (II)
    David Teniers the Younger | David Teniers | Adriaen Brouwer | Jan Brueghel (I) | Jan Brueghel the Elder
    Jan Brueghel the Younger | Jan Brueghel (II) | Joos de Momper (II) | Jan Fyt | Daniel Seghers
    Sebastiaan Vrancx | Frans Francken (II) | Frans Francken II. | Jan van Kessel the Elder | Jan van Kessel (I)
    Cornelis Schut | Gaspar de Crayer | Peeter Neeffs the Elder | Osias Beert | Clara Peeters | Peeter Gijsels
    Michael Sweerts | Cornelius Norbertus Gijsbrechts | Frans Snijders | Sebastian Vrancx | Pieter Gijsels
    Cornelis Norbertus Gijsbrechts | Jan Brueghel st.`,
  'Italian Baroque': `
    Caravaggio | Guido Reni | Giovanni Francesco Barbieri, called Guercino | Guercino | Salvator Rosa
    Bernardo Strozzi | Alessandro Magnasco | Giuseppe Maria Crespi | Annibale Carracci | Agostino Carracci
    Lodovico Carracci | Ludovico Carracci | Domenichino | Francesco Albani | Pietro da Cortona | Mattia Preti
    Luca Giordano | Orazio Gentileschi | Artemisia Gentileschi | Carlo Maratti | Girolamo Troppa | Filippo Lauri
    Domenico Fetti | Bernardo Cavallino | Carlo Dolci`,
  'Spanish Golden Age': `
    Diego Velázquez | Bartolomé Esteban Murillo | Francisco de Zurbarán | Juan van der Hamen y León
    Juan de Valdés Leal | Jusepe de Ribera`,
  'French Classicism': `
    Claude Lorrain | Nicolas Poussin | Sébastien Bourdon | Philippe de Champaigne | Laurent de La Hyre
    Gaspard Dughet | Charles Le Brun | Eustache Le Sueur`,
  Gothic: `
    Simone Martini | Duccio di Buoninsegna | Giotto | Andrea di Bartolo | Puccio di Simone | Allegretto Nuzi
    Nardo di Cione | Paolo di Giovanni Fei | Giovanni Baronzio | Niccolò di Segna | Lorenzo Monaco | Agnolo Gaddi
    Lorenzo di Niccolò | Bernardo Daddi | Pietro Lorenzetti | Gentile da Fabriano | Jaume Ferrer the Younger`,
  'Italian Renaissance': `
    Leonardo da Vinci | Raphael | Sandro Botticelli | Titian | Tizian | Giorgione | Giovanni Bellini | Fra Angelico
    Fra Filippo Lippi | Filippino Lippi | Domenico Veneziano | Andrea del Castagno | Masolino da Panicale
    Benozzo Gozzoli | Piero di Cosimo | Piero della Francesca | Andrea Mantegna | Pietro Perugino | Luca Signorelli
    Domenico Ghirlandaio | Lorenzo di Credi | Francesco Botticini | Neri di Bicci | Sano di Pietro
    Giovanni di Paolo | Matteo di Giovanni | Neroccio de' Landi | Benvenuto di Giovanni | Master of the Osservanza
    Cosmè Tura | Francesco del Cossa | Ercole de' Roberti | Carlo Crivelli | Vittore Carpaccio | Cima da Conegliano
    Alvise Vivarini | Bartolomeo Vivarini | Lorenzo Lotto | Sebastiano del Piombo | Cariani
    Giovanni Girolamo Savoldo | Bernardino Luini | Andrea del Sarto | Fra Bartolommeo | Correggio | Dosso Dossi
    Garofalo | Giuliano Bugiardini | Giovanni Battista Moroni | Giambattista Moroni | Paolo Veronese | Veronese
    Jacopo Bassano | Antonello da Messina | Jacopo Bellini | Bachiacca | Titiaan | Bacchiacca | Bartolommeo Vivarini
    Giovanni Battista Cima da Conegliano`,
  Mannerism: `
    Jacopo Tintoretto | El Greco | Agnolo Bronzino | Pontormo | Rosso Fiorentino | Parmigianino | Joachim Wtewael
    Cornelis Cornelisz. van Haarlem | Abraham Bloemaert | Hendrick Goltzius | Giuseppe Arcimboldo | Lambert Sustris
    Bartholomeus Spranger | Angelo Bronzino | Joachim Anthonisz Wtewael | Joachim Anthoniz Wtewael
    Bartholomaeus Spranger`,
  'Early Netherlandish': `
    Jan van Eyck | Rogier van der Weyden | Hans Memling | Petrus Christus | Dieric Bouts | Hugo van der Goes
    Gerard David | Hieronymus Bosch | Geertgen tot Sint Jans | Master of the St Elizabeth Panels
    Master of the Amsterdam Death of the Virgin | Juan de Flandes | Michel Sittow | Joos van Cleve
    Quinten Massijs (I) | Quentin Massys | Jan Gossaert | Jan Mostaert | Jan Jansz Mostaert
    Jacob Cornelisz van Oostsanen | Master of Alkmaar | Cornelis Engebrechtsz | Joachim Patinir | Michiel Sittow
    Dirck Bouts`,
  'Northern Renaissance': `
    Albrecht Dürer | Lucas Cranach (I) | Lucas Cranach the Elder | Lucas Cranach the Younger
    Hans Holbein the Younger | Hans Baldung Grien | Matthias Grünewald | Albrecht Altdorfer | Bernhard Strigel
    Hans Süss von Kulmbach | Pieter Bruegel (I) | Pieter Bruegel the Elder | Jan van Scorel | Maarten van Heemskerck
    Anthonis Mor | Jan Cornelisz Vermeyen | Pieter Aertsen | Joachim Bueckelaer | Lucas van Valckenborch
    François Clouet | Corneille de Lyon | Bernard van Orley | Lucas van Leyden | Joachim Beuckelaer
    Maerten van Heemskerck | Antonis Mor | Lucas Cranach (II)`,
  Rococo: `
    Antoine Watteau | Jean Honoré Fragonard | François Boucher | Nicolas Lancret | Jean-Baptiste Pater
    Jean-Baptiste Joseph Pater | Jean-Marc Nattier | François-Hubert Drouais | Charles Amédée Philippe Van Loo
    Carle Van Loo | Christophe Huet | Jean-Baptiste Oudry | Giovanni Battista Tiepolo | Giovanni Domenico Tiepolo
    Sebastiano Ricci | Giovanni Antonio Pellegrini | Corrado Giaquinto | Pietro Longhi | Rosalba Carriera
    Pietro Rotari | Jacob de Wit | C.G. Pilo | Jean-Baptiste Greuze | Louis Tocqué | Jean Baptiste François Pater`,
  Orientalism: `
    Jean Baptiste Vanmour`,
  'Veduta Painting': `
    Canaletto | Francesco Guardi | Bernardo Bellotto | Antonio Joli | Michele Marieschi | Luca Carlevarijs`,
  'British School': `
    Thomas Gainsborough | Gainsborough Dupont | Joshua Reynolds | George Romney | Henry Raeburn | Thomas Lawrence
    John Hoppner | Arthur Devis | George Stubbs | Joseph Wright of Derby | William Hogarth | Allan Ramsay
    George Morland | Richard Wilson | John Opie | William Beechey | Johann Zoffany`,
  Neoclassicism: `
    Jacques-Louis David | Jean-Auguste-Dominique Ingres | Antoine-Jean Gros | Anne-Louis Girodet de Roucy-Trioson
    Pierre-Paul Prud'hon | Charles Meynier | Élisabeth-Louise Vigée Le Brun | Angelica Kauffmann
    Anton Raphael Mengs | Nicolai Abildgaard | Asmus Jacob Carstens | Jean-Victor Bertin
    Pierre-Henri de Valenciennes | Mattheus Ignatius van Bree | Anne-Louis Girodet de Roussy-Trioson
    Anne Louis Girodet-Trioson | Elisabeth Louise Vigée-LeBrun`,
  Romanticism: `
    Caspar David Friedrich | Carl Gustav Carus | Johan Christian Dahl | J.C. Dahl | Ernst Ferdinand Oehme
    Peder Balke | Joseph Mallord William Turner | John Constable | John Martin | William Blake | Henry Fuseli
    Richard Parkes Bonington | Eugène Delacroix | Théodore Gericault | Théodore Géricault | Ary Scheffer
    Horace Vernet | Eugène Isabey | Théodore Gudin | Alexandre-Gabriel Decamps | Francisco Goya | Ivan Aivazovsky
    Barend Cornelis Koekkoek | Andreas Schelfhout | Wijnand Nuijen | Raden Sarief Bastaman Saleh
    Philipp Otto Runge | Karl Friedrich Schinkel | Carl Blechen | Louis Gurlitt | Edwin Landseer | Karol Marko st.
    Karol Marko ml. | Francisco de Goya`,
  'Danish Golden Age': `
    C.W. Eckersberg | Christen Købke | Wilhelm Bendz | Constantin Hansen | Martinus Rørbye | Jørgen Roed
    Wilhelm Marstrand | Johan Thomas Lundbye | P.C. Skovgaard | Dankvart Dreyer | C.A. Jensen | Ditlev Blunck
    Jørgen V. Sonne | Albert Küchler | Ernst Meyer | Fritz Petzholdt | Vilhelm Kyhn | F. Sødring | Vilhelm Petersen
    Louis Aumont | J.L. Jensen | Christine Løvmand | Otto Didrik Ottesen | Thorald Brendstrup | Emanuel Larsen
    J.P. Møller | Emil Ditlev Bærentzen | Julius Friedlænder | Niels Simonsen | David Monies
    Anders Christian Lunde | Ditlev Martens | Adam Müller | Frederik Rohde | Carl Dahl | Hermania Neergaard
    Julius Exner | Frederik Vermehren | Christen Dalsgaard | Lorenz Frølich | Godtfred Rump | Frederik Sødring
    Christoffer Wilhelm Eckersberg | O.D. Ottesen`,
  'Hudson River School': `
    Thomas Cole | Asher Brown Durand | Asher B. Durand | Frederic Edwin Church | Albert Bierstadt
    John Frederick Kensett | Jasper Francis Cropsey | Jasper F. Cropsey | Sanford Robinson Gifford | Thomas Doughty
    David Johnson | William Stanley Haseltine | Worthington Whittredge | Thomas Moran`,
  Tonalism: `
    George Inness | Alexander H. Wyant | Henry Ward Ranger | Thomas Wilmer Dewing | Ralph Albert Blakelock
    Dwight William Tryon | Ralph A. Blakelock`,
  'Early American Art': `
    Gilbert Stuart | John Singleton Copley | Thomas Sully | Charles Willson Peale | Rembrandt Peale
    Raphaelle Peale | Charles Peale Polk | James Peale | Benjamin West | John Trumbull | Ralph Earl
    Jacob Eichholtz | John Neagle | Samuel F. B. Morse | Chester Harding | John Vanderlyn | Mather Brown
    John Wesley Jarvis | Matthew Harris Jouett | Henry Inman | Joseph Badger | John Wollaston | Robert Feke
    Jeremiah Theus | Joseph Blackburn | Edward Savage | Matthew Pratt | John Smibert | Robert Street | John Durand`,
  'American Folk Art': `
    American 19th Century | American 18th Century | Ammi Phillips | Erastus Salisbury Field | Edward Hicks
    Joshua Johnson | William Matthew Prior | Thomas Chambers | Joseph Whiting Stock | The Denison Limner
    The Beardsley Limner | The Sherman Limner | The Gansevoort Limner | The Schuyler Limner | Prior-Hamblin School
    Thomas Skynner | Winthrop Chandler | William Jennys | Asahel Powers | Susan C. Waters | Royall Brewster Smith
    Linton Park | Leila T. Bauman | Charles C. Hofmann | Benjamin Greenleaf | Isaac Sheffield | Elias V. Coe
    Frederick W. Mayhew`,
  'Barbizon School': `
    Jean-Baptiste-Camille Corot | Jean Baptiste Camille Corot | Camille Corot | Théodore Rousseau
    Charles-François Daubigny | Jean-François Millet | Narcisse Virgile Diaz de la Peña | Narcisse Diaz de la Peña
    Jules Dupré | Constant Troyon | Henri-Joseph Harpignies | Charles Jacque | Charles-Émile Jacque`,
  Realism: `
    Gustave Courbet | Honoré Daumier | Jules Breton | Jules Bastien-Lepage | Rosa Bonheur | Théodule Ribot
    Alphonse Legros | Thomas Eakins | Winslow Homer | Eastman Johnson | Henry Ossawa Tanner | Ilya Repin | L.A. Ring
    Hans Smidth | H.A. Brendekilde | Erik Henningsen | Théodule Augustin Ribot`,
  'Hague School': `
    Jozef Israëls | Jacob Maris | Matthijs Maris | Willem Maris | Anton Mauve | Johan Hendrik Weissenbruch
    Hendrik Willem Mesdag | Johannes Bosboom | Willem Roelofs (I) | Paul Joseph Constantin Gabriël | Gerard Bilders
    Bernardus Johannes Blommers | David Adolph Constant Artz | Théophile de Bock | Geo Poggenbeek
    Albert (1844-1914) Neuhuys | Johannes Warnardus Bilders | Albert Neuhuys`,
  'Academic Art': `
    William Adolphe Bouguereau | Jean-Léon Gérôme | Ernest Meissonier | Lourens Alma Tadema | Thomas Couture
    Carl Bloch | Alexandre Cabanel | Jean-Jacques Henner | Henri Regnault | Gyula Benczúr | Kenyon Cox
    Lawrence Alma-Tadema`,
  Impressionism: `
    Claude Monet | Auguste Renoir | Pierre-Auguste Renoir | Edgar Degas | Camille Pissarro | Alfred Sisley
    Berthe Morisot | Mary Cassatt | Edouard Manet | Gustave Caillebotte | Frédéric Bazille | Armand Guillaumin
    Eugène Boudin | Johan Barthold Jongkind | Stanislas Lépine | Jean-Louis Forain | Jean François Raffaëlli
    Theodor Philipsen | Marie Bracquemond | Eva Gonzalès | Ladislav Mednyánszky`,
  'Amsterdam Impressionism': `
    George Hendrik Breitner | Isaac Israels | Willem Witsen | Willem de Zwart | Floris Verster | Eduard Karsen
    Jac van Looij`,
  'American Impressionism': `
    Childe Hassam | William Merritt Chase | John Henry Twachtman | Julian Alden Weir | Theodore Robinson
    Edmund Tarbell | Willard Leroy Metcalf | Frederick Carl Frieseke | Frank Weston Benson | John Singer Sargent
    Edmund Charles Tarbell`,
  'Skagen Painters': `
    P.S. Krøyer | Michael Ancher | Anna Ancher | Laurits Tuxen | Viggo Johansen | Christian Krohg | Oscar Björck`,
  'Post-Impressionism': `
    Vincent van Gogh | Paul Cezanne | Paul Cézanne | Paul Gauguin | Georges Seurat | Paul Signac
    Henri de Toulouse-Lautrec | Emile Bernard | Henri Rousseau | Maurice Prendergast | Henri-Edmond Cross
    Maxime Maufra`,
  'Les Nabis': `
    Edouard Vuillard | Pierre Bonnard | Maurice Denis | Félix Vallotton | Paul Sérusier`,
  Symbolism: `
    Odilon Redon | Gustave Moreau | Arnold Böcklin | Pierre Puvis de Chavannes | Eugène Carrière | Jan Toorop
    Harald Sohlberg | Léon Spilliaert | Albert Pinkham Ryder | Fernand Khnopff | Vilhelm Hammershøi
    Harald Oscar Sohlberg`,
  'Ashcan School': `
    George Bellows | Robert Henri | George Luks | John Sloan | William Glackens | Everett Shinn
    William James Glackens`,
  Fauvism: `
    Henri Matisse | André Derain | Raoul Dufy | Emile Othon Friesz | Maurice de Vlaminck | Albert Marquet`,
  Expressionism: `
    Edvard Munch | Alexej von Jawlensky | Franz Marc | Wassily Kandinsky | Ernst Ludwig Kirchner | Egon Schiele`,
  'School of Paris': `
    Amedeo Modigliani`,
  Cubism: `
    Juan Gris | Roger de La Fresnaye | Pablo Picasso | Georges Braque`,
  'Danish Modernism': `
    Edvard Weie | Harald Giersing | Karl Isakson | J.A. Jerichau (II) | Astrid Holm | Ville Jais Nielsen | Olaf Rude
    Vilhelm Lundstrøm`,
  'Funen Painters': `
    Fritz Syberg | Peter Hansen | Johannes Larsen | Poul S. Christiansen | Anna Syberg | Alhed Larsen
    Christine Swane`,
  'Slovak Modernism': `
    Mikuláš Galanda | Cyprián Majerník | Zolo Palugyay | Arnold Peter Weisz-Kubínčan | Konštantín Bauer
    Ľudovít Fulla | Anton Jasusch`,
  'Mughal Painting': `
    Mughal India | Govardhan | Basavana | Bichitr | Hashim | Manohar | Farukh Chela | Chitarman II | Hunhar II
    Fayzullah | Muhammad Rizavi Hindi | Balchand | Abd al-Samad | Mir Sayyid Ali | Dharam Das | Fazl | Yusuf Ali
    Khem Karan | Lal Chand | Nur Muhammad | Aqil Khan | Mir Kalan Khan`,
  // Rajasthan and Malwa; the hill courts are Pahari. The Met and Cleveland draw the same line.
  'Rajput Painting': `
    Northwestern India | Northwest India | Central India | Chokha | Ghasi | Jai Ram | Jiva | Jugarsi, son of Jiva
    Mewar Stipple Master | Nihal Chand | Sahib Ram | Ruknuddin | Ustad Murad | Kushala | Amar Das Bhatti | Dana Bhatti`,
  'Pahari Painting': `
    Northern India | Nainsukh | Purkhu | Fattu | Sanju | Master of the court of Mandi`,
  'Company School': `
    Kehar Singh`,
  'Kalighat Painting': `
    Shri Gobinda Chandra Roy`,
  // What is left once the schools above are taken out.
  'Indian Painting': `
    India | Eastern India | Western India | Southern India | South India`,
  'Chinese Painting': `
    China | Chen Hongshou | Song Xu | Zha Shibiao | Shen Zhou | Hua Yan | Min Zhen | Zhai Dakun | Zeng Yandong
    Mei Qing | Shitao | Xiao Yuncong | Zhang Ruoai | Wang Gai | Fan Qi | Li Gonglin | Ma Yuan | Ma Lin | Bian Wenjin
    Tao Hong | Guo Min | Chinese Qing Dynasty`,
  'Ukiyo-e': `
    Utagawa Hiroshige | Katsushika Hokusai | Kitagawa Utamaro | Teisai Hokuba | Utagawa Kuniyoshi | Utagawa Toyokuni
    Torii Kiyonaga`,
  'Kano School': `
    Kano Motonobu | Kano Tan’yū | Kano Naonobu | Kano Hideyori | Kano Eitoku | Kano Sansetsu | Kano Shōei`,
  Rinpa: `
    Tawaraya Sōtatsu | Ogata Kōrin | Watanabe Shikō | Ogata Kenzan | Sakai Hōitsu | Suzuki Kiitsu`,
  'Japanese Painting': `
    Japan | Sesshū Tōyō | Sesson Shūkei | Sōami | Yoshitsugu Haizan | Tani Bunchō | Tsubaki Chinzan
    Matsumura Goshun | Mori Sosen | Shibata Zeshin | Shokadō Shōjō`,
  'Korean Painting': `
    Korea`,
  'Himalayan Painting': `
    Tibet | Central Tibet | Western Tibet | Nepal`
};

// Movements that cover only part of a career, or that later copies would otherwise borrow.
// Compared with the first year in the museum's date; undated works pass unless there is a start year.
const STYLE_YEARS: Record<string, { from?: number; to: number }> = {
  'Dutch Golden Age': { to: 1720 },
  'Flemish Baroque': { to: 1700 },
  'Italian Renaissance': { to: 1600 },
  'Danish Golden Age': { to: 1869 },
  Tonalism: { from: 1878, to: 1920 },
  Fauvism: { from: 1904, to: 1908 }
};

// Cleveland credits many Indian works only to a region ("India", "Northern India"). These take their
// school from the culture line of the museum's own record.
const INDIAN_WORKS: Record<string, string> = {
  'Mughal Painting': `
    1917-1065 1917-1067 1920-1967 1920-1968 1920-1970 1928-797 1932-117 1932-36 1932-36-b 1939-163 1940-1197
    1944-497 1944-501 1947-4 1947-503 1960-50 1968-71 1969-65 1971-304 1971-306 1971-81 1971-85 1971-89 1971-90
    2009-316 2009-317 2013-298 2013-299 2013-302 2013-303 2013-303-a 2013-312 2013-326-a 2013-330-a 2013-332
    2013-334 2013-338 2013-339 2013-341-a 2013-342-a 2013-351 2013-351-a 2013-351-b 2013-352 2013-353`,
  'Rajput Painting': `
    1933-452 1946-359 1960-283 1960-46 1960-54 1964-389 1964-51 1965-32 1968-107 1968-109 1969-77 1971-92
    1977-60 1985-187 1986-174 1987-161 1988-120 1989-341 1989-342 1989-343 1990-38 1992-84 2008-297 2018-154`,
  'Pahari Painting': `
    1934-217 1936-683 1965-335 1966-27 1989-335 2011-138`,
  'Deccan Painting': `
    2006-203 2013-288 2013-289-a 2013-290 2013-291`,
  'Company School': `
    1972-285 1982-119 1990-67 1992-142 2007-220 2011-137`,
  'Indian Painting': `
    1960-53 1971-171 1971-82 1971-87 1976-26 2018-168 2018-189 2018-200`
};

// Single works whose credit in the index is not enough, checked against the museum's own record.
const STYLE_BY_FILE = new Map<string, string | null>([
  // Cleveland: "imitator of" or "copy after" the named artist.
  ...[
    'ts-vl-0049', 'ts-vl-0352', 'cle-1915-728', 'cle-1916-1036', 'cle-1916-1051', 'cle-1916-1052', 'cle-1918-865',
    'cle-1927-397', 'cle-1964-290', 'cle-1966-208', 'cle-1973-33', 'cle-1980-277', 'cle-1980-291',
    'cle-1916-784', 'cle-1916-805', 'cle-1916-1039', 'cle-1916-2059', 'cle-1949-189'
  ].map(id => [`${id}.jpg`, null] as [string, null]),
  // Washington: anonymous American works it does not class as naive (folk) art.
  ...[
    1102, 1107, 3206, 3207, 3209, 34057, 34085, 34092, 34103, 34106, 34115, 34120, 34128, 46099, 73439, 83883
  ].map(id => [`nga-${id}.jpg`, null] as [string, null]),
  // Japanese prints: one Buddhist, three of the floating world.
  ['ts-vl-0140.jpg', null],
  ['ts-vl-0144.jpg', 'Ukiyo-e'],
  ['ts-vl-0145.jpg', 'Ukiyo-e'],
  ['ts-vl-0147.jpg', 'Ukiyo-e'],
  ...Object.entries(INDIAN_WORKS).flatMap(([style, ids]) =>
    ids
      .trim()
      .split(/\s+/)
      .map(id => [`cle-${id}.jpg`, style] as [string, string])
  )
]);

const styleByArtist = new Map<string, string>();
for (const [style, names] of Object.entries(STYLE_ARTISTS)) {
  for (const name of names.split(/[|\n]/)) {
    const key = foldText(name);
    if (key) styleByArtist.set(key, style);
  }
}

const styleByName = new Map(Object.keys(STYLE_ARTISTS).map(style => [foldText(style), style]));
for (const style of ['Chinese Woodblock Prints', 'Madhubani Painting', 'Deccan Painting']) styleByName.set(foldText(style), style);

const PREFIX_RE =
  /^(probably |possibly |attributed to |after |copy after |follower of |circle of |school of |studio of |workshop of |sir )+/;
const SUFFIX_RE = / (workshop|studio)$/;

function lookUp(name: string): string | null {
  const key = foldText(name);
  return styleByArtist.get(key) ?? styleByArtist.get(key.replace(PREFIX_RE, '').replace(SUFFIX_RE, '')) ?? null;
}

const cache = new Map<string, string | null>();

function styleOfArtist(artist: string): string | null {
  const known = cache.get(artist);
  if (known !== undefined) return known;

  let style = lookUp(artist);
  if (!style && /^unknown \(/i.test(artist)) {
    // Every work credited this way to China is a woodblock print in Cleveland's records.
    if (/china/i.test(artist)) style = 'Chinese Woodblock Prints';
    else if (/korea/i.test(artist)) style = 'Korean Painting';
    else if (/japan/i.test(artist)) style = 'Japanese Painting';
  }
  if (!style) {
    // Joint credits ("Jan van der Heyden and Adriaen van de Velde") count only when every named
    // painter belongs to the same school; otherwise it may be a later copy or a disputed work.
    // Split BEFORE stripping parentheticals so numbered/dated keys like "Joos de Momper (II)"
    // or "Jan van Kessel (1641-1680)" still match before falling back to stripped names.
    const parts = artist
      .split(/,| and /)
      .map(part => part.trim())
      .filter(part => part && !/^(the )?(workshop|studio)\??$/i.test(part.replace(/\([^)]*\)/g, '').trim()));
    // "(II)" is a different person from the plain name, so it must be listed to count.
    const resolvePart = (part: string) =>
      lookUp(part) ?? (/\((II|III|IV)\)/.test(part) ? null : lookUp(part.replace(/\([^)]*\)/g, ' ')));
    const styles = new Set(parts.map(resolvePart));
    if (styles.size === 1) [style] = styles;
  }
  cache.set(artist, style);
  return style;
}

// Anonymous Dutch works the museum dates to the 1600s.
const ANONYMOUS_DUTCH_RE = /^unknown artist, (northern netherlands|holland|amsterdam)$/i;
const SEVENTEENTH_CENTURY_RE = /^(c\.\s*)?16\d\d(\s*[–−-]\s*(c\.\s*)?16\d\d)?$/;

// Cleveland credits its Kalighat albums (c. 1880–90) and Madhubani works (1900s) only to "Eastern India".
const KALIGHAT_DATE_RE = /^c\.\s*18[89]0$/;

type Styled = Pick<Painting, 'artist' | 'date'> & { file?: string };

export function styleOf({ artist, date, file }: Styled): string | null {
  const byFile = file ? STYLE_BY_FILE.get(file) : undefined;
  if (byFile !== undefined) return byFile;
  const cleanArtist = artist?.trim();
  if (!cleanArtist) return null;
  const cleanDate = date?.trim() ?? '';
  if (ANONYMOUS_DUTCH_RE.test(cleanArtist) && SEVENTEENTH_CENTURY_RE.test(cleanDate)) return 'Dutch Golden Age';
  if (cleanArtist === 'Eastern India' && KALIGHAT_DATE_RE.test(cleanDate)) return 'Kalighat Painting';
  if (cleanArtist === 'Eastern India' && cleanDate === '1900s') return 'Madhubani Painting';
  const style = styleOfArtist(cleanArtist);
  const years = style ? STYLE_YEARS[style] : undefined;
  if (!years) return style;
  const year = Number(/1\d{3}/.exec(cleanDate)?.[0] ?? NaN);
  if (Number.isNaN(year)) return years.from ? null : style;
  return year >= (years.from ?? 0) && year <= years.to ? style : null;
}

/** Resolves a search like "danish golden age" to its display name, or null when it is not a style. */
export function findStyle(query: string): string | null {
  return styleByName.get(foldText(query)) ?? null;
}

/** The most common schools and styles across the given paintings, strongest first. */
export function topStyles(paintings: Styled[], limit = 3): string[] {
  const counts = new Map<string, number>();
  for (const p of paintings) {
    const style = styleOf(p);
    if (style) counts.set(style, (counts.get(style) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([style]) => style);
}
