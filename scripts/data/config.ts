/** Hand-made decisions: which territories exist, how they are grouped, what they are called. */
import type { LngLat, Region, StatDef, StatId } from '../../shared/types';

const w = (s: string) => s.trim().split(/\s+/);

// ───────── Tiers ─────────
export const TIER1 = w(`
DEU FRA ESP PRT ITA GBR IRL NLD BEL LUX CHE AUT POL CZE SVK HUN ROU BGR GRC HRV SVN SRB BIH UKR BLR RUS NOR SWE FIN DNK ISL EST LVA LTU TUR CYP MLT MCO VAT
USA CAN MEX CRI PAN CUB JAM DOM BRA ARG CHL PER COL VEN ECU BOL PRY URY
CHN JPN KOR PRK MNG TWN IND PAK BGD NPL LKA AFG IRN IRQ SAU ARE QAT YEM ISR PSE JOR LBN SYR KAZ GEO THA VNM KHM MMR MYS SGP IDN PHL
EGY LBY TUN DZA MAR SDN ETH SOM KEN TZA NGA GHA CMR COD AGO ZAF ZWE MDG
AUS NZL FJI PNG BHS GTM`);

export const SOVEREIGN_EXTRA = w('VAT PSE XKX TWN');

export const TIER3 = w(`
ABW AIA ALA ASM ATA BES BLM BMU CCK COK CUW CXR CYM ESH FLK FRO GGY GIB GLP GRL GUF GUM HKG IMN JEY MAC MAF MNP MSR MTQ MYT NCL NFK NIU
PCN PRI PYF REU SGS SHN SJM SPM SXM TCA TKL VGB VIR WLF`);

// ───────── Natural Earth map units → territory id ─────────
/** By GU_A3. `null` = leave out (uninhabited rocks, reefs, overlays on top of another unit). */
export const UNIT_TO_ID: Record<string, string | null> = {
  GAZ: 'PSE', WEB: 'PSE', SAH: 'ESH', KOS: 'XKX', ALD: 'ALA', SDS: 'SSD',
  FXX: 'FRA', GUF: 'GUF', MTQ: 'MTQ', GLP: 'GLP', REU: 'REU', MYT: 'MYT',
  NOW: 'NOR', NSV: 'SJM', NJM: null, BVT: null, NLX: 'NLD', NLY: 'BES', TKL: 'TKL', CCK: 'CCK', CXR: 'CXR',
  // Unrecognised or special zones are folded into the state they are internationally counted to, or that administers them.
  SOL: 'SOM', CYN: 'CYP', CNM: 'CYP', ESB: 'CYP', WSB: 'CYP', KAB: 'KAZ', USG: 'CUB', BRI: 'BRA', KAS: 'IND', SPI: 'CHL', BRT: 'EGY',
  SYU: 'SYR', KNX: 'KOR', KNZ: 'PRK', PFA: null, CSI: null, PGA: null, CLP: null, ATC: null, BJN: null, SER: null, SCR: null,
  HMD: null, IOT: null, ATF: null,
};
export const DROP_ADM0 = new Set(['UMI']);
/** Point inside Crimea: Natural Earth draws it with Russia, the UN General Assembly (68/262) counts it to Ukraine. */
export const CRIMEA_POINT: [number, number] = [34.3, 45.3];

/** Real land borders too short, or cut by a channel, in the source geometry. */
export const EXTRA_BORDERS: Record<string, [number, number]> = { 'BWA|ZMB': [25.2636, -17.7936], 'CHN|MAC': [113.5487, 22.2163] };

/** The source's figure for Serbia still includes Kosovo. */
export const AREA: Record<string, number> = { SRB: 77474 };

// ───────── Names ─────────
export const NAMES: Record<string, string> = {
  COD: 'DR Congo', COG: 'Republic of the Congo', SHN: 'Saint Helena, Ascension and Tristan da Cunha', TUR: 'Turkey', SGS: 'South Georgia and the South Sandwich Islands',
  VIR: 'US Virgin Islands', CCK: 'Cocos Islands', XKX: 'Kosovo', TLS: 'Timor-Leste', PYF: 'French Polynesia', SJM: 'Svalbard', ALA: 'Åland',
};
export const EXTRA_ALIASES: Record<string, string[]> = {
  USA: ['USA', 'US', 'United States of America', 'America', 'Vereinigte Staaten', 'Amerika'], GBR: ['UK', 'Great Britain', 'Britain', 'Großbritannien', 'Vereinigtes Königreich'],
  ARE: ['UAE', 'Emirates', 'Vereinigte Arabische Emirate', 'VAE', 'Emirate'], CIV: ["Côte d'Ivoire", 'Elfenbeinküste'], BLR: ['Weißrussland', 'Belarus'],
  MMR: ['Burma', 'Birma', 'Myanmar'], CZE: ['Czech Republic', 'Tschechien', 'Tschechische Republik', 'Česko'], NLD: ['Holland', 'Niederlande', 'The Netherlands'], SWZ: ['Swaziland', 'Swasiland'],
  MKD: ['Macedonia', 'Mazedonien', 'Nordmazedonien'], TLS: ['East Timor', 'Osttimor', 'Timor Leste'], CPV: ['Cabo Verde', 'Kapverden', 'Kap Verde'], TUR: ['Türkiye', 'Türkei'],
  COD: ['Democratic Republic of the Congo', 'Congo-Kinshasa', 'DRC', 'Demokratische Republik Kongo', 'DR Kongo', 'Kongo-Kinshasa', 'Zaire'],
  COG: ['Congo', 'Congo-Brazzaville', 'Republic of Congo', 'Kongo', 'Republik Kongo', 'Kongo-Brazzaville'],
  VAT: ['Vatican', 'Holy See', 'Vatikan', 'Vatikanstadt', 'Heiliger Stuhl'], PSE: ['Palästina', 'State of Palestine', 'Palestinian Territories'], RUS: ['Russian Federation', 'Russland'],
  KOR: ['Südkorea', 'Republic of Korea'], PRK: ['Nordkorea', "Democratic People's Republic of Korea", 'DPRK'], SYR: ['Syrien'], LAO: ['Laos'], VNM: ['Viet Nam'], FSM: ['Federated States of Micronesia', 'Mikronesien'],
  BIH: ['Bosnia', 'Bosnia-Herzegovina', 'Bosnien', 'Bosnien-Herzegowina', 'Bosnien und Herzegowina', 'BiH'], STP: ['Sao Tome', 'São Tomé'], ATG: ['Antigua', 'Antigua und Barbuda'], TTO: ['Trinidad', 'Trinidad und Tobago'],
  VCT: ['Saint Vincent', 'St. Vincent', 'St. Vincent and the Grenadines', 'St. Vincent und die Grenadinen'], KNA: ['Saint Kitts', 'St. Kitts and Nevis', 'St. Kitts und Nevis'], LCA: ['St. Lucia'],
  PNG: ['PNG', 'Papua-Neuguinea', 'Papua Neuguinea'], NZL: ['Neuseeland', 'Aotearoa'], CAF: ['CAR', 'Zentralafrikanische Republik', 'ZAR', 'Zentralafrika'], DOM: ['Dominikanische Republik', 'Dom Rep'],
  SHN: ['Saint Helena', 'St. Helena', 'Sankt Helena'], SGS: ['South Georgia', 'Südgeorgien'], SJM: ['Svalbard and Jan Mayen', 'Spitsbergen', 'Spitzbergen'], CCK: ['Cocos (Keeling) Islands', 'Keeling Islands', 'Kokosinseln'],
  BES: ['Bonaire', 'Bonaire, Sint Eustatius and Saba', 'BES Islands', 'Karibische Niederlande'], ESH: ['Westsahara', 'Sahrawi Arab Democratic Republic'], FLK: ['Malvinas', 'Falklandinseln', 'Falklands'],
  VIR: ['United States Virgin Islands', 'U.S. Virgin Islands', 'Amerikanische Jungferninseln'], VGB: ['Britische Jungferninseln'], HKG: ['Hongkong'], MAC: ['Macao'], TWN: ['Republic of China', 'Chinese Taipei'],
  GRL: ['Grönland', 'Kalaallit Nunaat'], FRO: ['Färöer', 'Färöer-Inseln', 'Faeroe Islands'], MAF: ['Saint-Martin', 'St. Martin'], SXM: ['St. Maarten', 'Saint Maarten'], BLM: ['St. Barts', 'St. Barth', 'Saint Barts'],
  SVK: ['Slowakei'], IRL: ['Republic of Ireland', 'Irland', 'Éire'], GMB: ['The Gambia'], BHS: ['The Bahamas'], MDA: ['Moldawien', 'Republik Moldau', 'Moldau'], KGZ: ['Kirgistan', 'Kirgisistan'], SLB: ['Salomonen', 'Solomons'],
  MDV: ['Malediven'], LKA: ['Ceylon'], ASM: ['Amerikanisch-Samoa'], GUF: ['Französisch-Guayana'], PYF: ['Französisch-Polynesien', 'Tahiti'], NCL: ['Neukaledonien'], IMN: ['Mann'], XKX: ['Kosova'],
  ALA: ['Åland Islands', 'Ålandinseln'], MNP: ['Northern Marianas', 'Nördliche Marianen'], TCA: ['Turks and Caicos', 'Turks- und Caicosinseln'], PCN: ['Pitcairn', 'Pitcairninseln'], WLF: ['Wallis und Futuna'], ATA: ['Antarktis'],
};

// ───────── Capitals: which one, where a country has several (or GeoNames disagrees with common use) ─────────
/** GeoNames city name, matched inside the country. */
export const CAPITAL_OVERRIDES: Record<string, string> = { PSE: 'Ramallah', ZAF: 'Pretoria', BOL: 'Sucre', NLD: 'Amsterdam', LKA: 'Sri Jayewardenepura Kotte', BES: 'Kralendijk', ISR: 'Jerusalem', ESH: 'Laayoune' };

// ───────── Cities ─────────
/** Corrections to GeoNames entries, by id: Sintra lies in the sea there, Smara in Morocco. */
export const CITY_FIX: Record<string, { at?: LngLat; country?: string }> = { 2262912: { at: [-9.388, 38.8] }, 2461874: { country: 'ESH' } };
/** Entries that repeat another one: Fort-de-France is listed for France and for Martinique. */
export const SAME_CITY: Record<string, string> = { 6690660: '3570675' };
/** Boroughs and districts that GeoNames codes as towns although they are part of the city around them, and small places with a district's population (country:name). */
export const NOT_CITIES = new Set(`ISR:Ariel|ISR:Modiin Ilit|CHN:Pudong|CHN:Bao'an|CHN:Minhang|CHN:Baoshan|CHN:Putuo|CHN:Songjiang|CHN:Qingpu|CHN:Yangpu|CHN:Xuhui|CHN:Changning|CHN:Hongkou|CHN:Huangpu|CHN:Dachang|CHN:Banan|CHN:Tongshan|CHN:Xiuying
USA:Brooklyn|USA:Queens|USA:Manhattan|USA:The Bronx|USA:Staten Island|USA:Bronx|MEX:Iztapalapa|MEX:Gustavo Adolfo Madero|MEX:Cuauhtémoc|HKG:Victoria|IRQ:Sadr City|IRQ:Abu Ghraib|ZAF:Soweto|IND:Rasapūdipalem|IND:Pimpri|IND:Najafgarh
TUR:Çankaya|TUR:Küçükçekmece|TUR:Bağcılar|TUR:Nilüfer|TUR:Karabağlar|TUR:Bornova|TUR:Muratpaşa|TUR:Konak|IRN:Three Castles|PHL:Budta|MYS:Kampung Baru Subang|MYS:Bukit Rahman Putra|AGO:Mulenvos|AGO:Kikolo|AGO:Maianga|AGO:Camama|AGO:Golfe|TWN:Fongshan District|DZA:Bab Ezzouar|GBR:Washington
IND:Hanjishart|IND:Kallakurichi|IND:Nowrangapur|IND:Kanayannur|IND:Borivali|IND:Narela|JPN:Aihara|GIN:Camayenne|SAU:Sulţānah|CHN:Pujiang|CHN:Wuzhong|CHN:Jiading|PHL:Malingao|PAK:Arifwala|PAK:Battagram|PAK:Chunian|AGO:Calumbo|AGO:Viana|AGO:Hoji ya Henda
TUR:Esenyurt|CIV:Abobo|KHM:Takeo|IDN:Situbondo|IDN:Jepara|NGA:Agege
USA:Meads|USA:Socorro Mission Number 1 Colonia|MYS:Seremban 2|PRK:Sŭngho 1-tong|USA:Klein|USA:Lexington-Fayette|USA:Cypress|USA:Tri-Cities|RUS:Port-Vladimir|BRA:Barra da Tijuca|BRA:Jardim Presidente Dutra|BRA:Ceilândia|BRA:Samambaia|JPN:Kōtō City|JPN:Shinagawa City|JPN:Minato|JPN:Minamirinkan
AGO:Talatona|AGO:Nova Vida|AGO:Ramiros|AGO:Navegantes|TUR:Sancaktepe|TUR:Maltepe|TUR:Beylikdüzü|TUR:Sultanbeyli|TUR:Merkezefendi|TUR:Beykoz|MEX:Xochimilco|MEX:Tláhuac|DJI:Balbala|CIV:Cocody|GBR:Bexley|VEN:Alto Barinas
MYS:Pelentong|MYS:Mukim Pulai|MYS:Kampung Larkin Lama|MYS:Kota Damansara|MYS:Selayang Baru Utara|MYS:Taman Petaling|MYS:Kampung Kangkar Teberau|MYS:Setapak|MYS:Kota Kuala Muda|MYS:Kapar|MYS:Batu Caves|MYS:Paya Terubong|MYS:Seri Alam City
IND:Kulti|IND:Gajuwaka|IND:Bilimora|IND:Gauriganj|IND:Shyamnagar|IND:Punāsa|IND:Mulugu|IND:Gundupālaiyam|IND:Gyānpur|IND:Kushinagar|IND:Mango|NGA:Ebute Ikorodu|NGA:Akowonjo|NGA:Alimosho|NGA:Ogbia|NGA:Chakwama|SEN:Thiès Nones
PAK:Pindi Bhattian|PAK:Tando Bago|PAK:Chak Jhumra|PAK:Bhawana|PAK:Sinjhoro|PAK:Digri|PAK:Kunri|PAK:Talhar|PAK:Dajal|PAK:Qadirpur Ran|PAK:Shahkot|BGD:Mohammadpur|BGD:Hāthazāri|BGD:Savar Upazila|BGD:Shibganj|BGD:Srīpur|BGD:Nagar Naluākot|BGD:Karnaphuli|BGD:Kaliakair
PHL:Mansilingan|PHL:Santol|PHL:Mantampay|PHL:Libertad|IRQ:Abū al-Kahṣīb|IRQ:Al Madīnah|EGY:Al Zohur|ETH:Warder|SSD:Winejok|SOM:El Dibir|IDN:Percut|IDN:Loa Janan|IDN:Ciampea|IDN:Toli-Toli|IDN:Rengasdengklok|TWN:Bade District|CHN:Longgang District
CHN:Guankou|CHN:Heshan|CHN:Fengxiang|CHN:Guli|CHN:Dongcun|CHN:Hecun|CHN:Tantou|CHN:Tanggu|CHN:Jinshan|CHN:Luancheng|CHN:Dongsheng|CHN:Nanqiao|CHN:Wanxian|CHN:Zhu Cheng City|CHN:Panshan|HKG:Yuen Long San Hui`
  .split(/[|\n]/));
/** GeoNames gives these the population of their district, province or metropolis. City populations from Wikidata, by country:GeoNames name. */
export const CITY_POP: Record<string, number> = {
  'TWN:Taipei': 2_443_000, 'ZAF:Johannesburg': 4_803_000, 'PAK:Peshawar': 1_970_000, 'MAR:Rabat': 516_000, 'PRY:Asunción': 462_000, 'BOL:La Paz': 756_000, 'IND:Tirunelveli': 411_000, 'IRQ:Erbil': 846_000, 'MEX:Santiago de Querétaro': 795_000, 'BIH:Sarajevo': 276_000,
  'KEN:Kakamega': 92_000, 'PAK:Bannu': 62_000, 'PAK:Dera Ismail Khan': 110_000, 'PAK:Muzaffarābād': 150_000, 'PAK:Jalalpur Pirwala': 90_000, 'SOM:Borama': 68_000, 'MAR:Al Hoceïma': 50_000, 'THA:Samut Prakan': 51_000, 'THA:Chon Buri': 30_000, 'KWT:Al Aḩmadī': 31_000,
  'YEM:Mukalla': 144_000, 'MMR:Amarapura': 23_000, 'TZA:Kibaha': 23_000, 'TJK:Isfara': 55_000, 'TJK:Istaravshan': 64_000, 'TJK:Konibodom': 54_000, 'TJK:Kŭlob': 106_000, 'LBY:Zliten': 65_000, 'BGD:Nāgarpur': 33_000, 'ZMB:Solwezi': 91_000, 'MEX:Zumpango': 53_000, 'ECU:Latacunga': 77_000, 'PRK:Hŭngnam': 100_000,
};
/** Close to a far bigger city, but towns in their own right that people know. */
export const KEEP_SUBURBS = new Set(['USA:Newark', 'USA:Jersey City', 'FRA:Versailles', 'FRA:Saint-Denis', 'USA:Hoboken', 'USA:Beverly Hills', 'USA:Santa Monica', 'USA:Pasadena', 'USA:Long Beach', 'BRA:Niterói', 'JPN:Kawasaki', 'PHL:Makati City', 'PHL:Manila', 'EGY:Giza', 'CAN:Laval', 'ESP:Badalona', 'ESP:L\'Hospitalet de Llobregat', 'THA:Nonthaburi', 'GBR:Watford', 'DEU:Potsdam', 'IND:Noida', 'IND:Howrah', 'IND:Gurugram']);
/** Display names, by country:GeoNames name. The GeoNames name stays as an alias. */
export const CITY_NAMES: Record<string, string> = {
  'USA:New York City': 'New York', 'USA:Washington': 'Washington, D.C.', 'SAU:Makkah': 'Mecca', 'CAN:Québec': 'Quebec City', 'CAN:Montréal': 'Montreal', 'MMR:Nay Pyi Taw': 'Naypyidaw', 'NRU:Yaren District': 'Yaren', 'KIR:Tarawa': 'South Tarawa',
  'MNG:Ulan Bator': 'Ulaanbaatar', 'MAC:Macao': 'Macau', 'MDA:Chisinau': 'Chișinău', 'MDV:Male': 'Malé', 'ESP:Gasteiz / Vitoria': 'Vitoria-Gasteiz', 'MAR:Fes': 'Fez', 'MAR:Fès': 'Fez', 'ATG:Saint John’s': "Saint John's",
  'TON:Nuku‘alofa': "Nuku'alofa", 'VUT:Port-Vila': 'Port Vila', 'CHN:Xi’an': "Xi'an", 'CHE:Sankt Gallen': 'St. Gallen', 'TWN:New Taipei City': 'New Taipei', 'SAU:Al-Madinah al-Munawwarah': 'Medina', 'SAU:Medina': 'Medina', 'IRQ:Basrah': 'Basra', 'ARE:Al Ain City': 'Al Ain', 'YEM:Al Ḩudaydah': 'Al Hudaydah', 'CHN:Mianzhu, Deyang, Sichuan': 'Mianzhu', 'CHN:Chéngguān Qū': 'Chengguan', 'THA:Mueang Samut Prakan': 'Samut Prakan', 'TUR:Bingoel': 'Bingöl', 'TUR:İznik': 'İznik', 'TUR:Nicaea': 'İznik', 'DEU:Guelders': 'Geldern', 'USA:City of Milford (balance)': 'Milford', 'MEX:Palenque/Temp': 'Palenque', 'RUS:gorod Solnetchnogorsk': 'Solnechnogorsk', 'ISR:maalot Tarshīhā': "Ma'alot-Tarshiha", 'VNM:thị xã Quảng Trị': 'Quảng Trị', 'DZA:el hed': 'El Hed', 'TUR:Tokat Province': 'Tokat', 'RUS:Nizhniy Novgorod': 'Nizhny Novgorod', 'RUS:Orël': 'Oryol',
};
/** Common names GeoNames lacks or marks as historic; mostly German ones. */
export const CITY_ALIASES: Record<string, string[]> = {
  'UKR:Kyiv': ['Kiev', 'Kiew'], 'UKR:Kharkiv': ['Kharkov', 'Charkow'], 'UKR:Lviv': ['Lemberg', 'Lvov'], 'UKR:Odesa': ['Odessa'], 'UKR:Dnipro': ['Dnepropetrovsk'], 'IND:Kolkata': ['Calcutta', 'Kalkutta'], 'IND:Mumbai': ['Bombay'], 'IND:Chennai': ['Madras'],
  'IND:Bengaluru': ['Bangalore'], 'IND:Varanasi': ['Benares'], 'MMR:Yangon': ['Rangoon', 'Rangun'], 'VNM:Ho Chi Minh City': ['Saigon'], 'CHN:Guangzhou': ['Canton', 'Kanton'], 'CHN:Nanjing': ['Nanking'], 'POL:Wrocław': ['Breslau'], 'POL:Poznań': ['Posen'],
  'POL:Szczecin': ['Stettin'], 'POL:Katowice': ['Kattowitz'], 'POL:Gdańsk': ['Danzig'], 'POL:Łódź': ['Lodsch'], 'RUS:Kaliningrad': ['Königsberg'], 'SVN:Ljubljana': ['Laibach'], 'HRV:Zagreb': ['Agram'], 'ROU:Sibiu': ['Hermannstadt'], 'ROU:Braşov': ['Kronstadt'],
  'ROU:Cluj-Napoca': ['Klausenburg', 'Cluj'], 'ROU:Timişoara': ['Temeswar'], 'EST:Tallinn': ['Reval'], 'KAZ:Astana': ['Nur-Sultan'], 'FRA:Strasbourg': ['Straßburg'], 'FRA:Nice': ['Nizza'], 'MAR:Fes': ['Fès', 'Fes'], 'MAR:Fès': ['Fes'], 'SAU:Makkah': ['Mekka'], 'SAU:Mecca': ['Mekka'],
  'LKA:Sri Jayewardenepura Kotte': ['Kotte'], 'USA:Washington': ['Washington', 'Washington DC'], 'USA:Los Angeles': ['LA'], 'BFA:Ouagadougou': ['Wagadugu'], 'CMR:Yaoundé': ['Jaunde'], 'MRT:Nouakchott': ['Nuakschott'], 'NPL:Kathmandu': ['Katmandu'], 'BRA:Brasília': ['Brasilia'],
  'MDA:Chisinau': ['Kischinau', 'Kishinev'], 'YEM:Sanaa': ["Sana'a"], 'TZA:Dar es Salaam': ['Daressalam'], 'ISR:Jerusalem': ['Yerushalayim', 'Al-Quds'], 'PHL:Manila': ['Manila'], 'SWE:Gothenburg': ['Göteborg'], 'BGD:Chattogram': ['Chittagong'], 'BGD:Dhaka': ['Dacca'],
  'ZAF:Pretoria': ['Tshwane'], 'IDN:Jakarta': ['Djakarta'], 'VNM:Hanoi': ['Ha Noi'], 'KAZ:Almaty': ['Alma-Ata'], 'ESH:Laayoune': ['El Aaiún', 'El Ayoun'], 'GTM:Guatemala City': ['Guatemala'], 'PAN:Panama City': ['Panama'], 'TWN:Kaohsiung': ['Kaohsiung City'],
};

// ───────── Regions ─────────
const middleEast = w('BHR CYP EGY IRN IRQ ISR JOR KWT LBN OMN PSE QAT SAU SYR TUR ARE YEM');
const eastAsia = w('CHN JPN KOR PRK MNG TWN HKG MAC');
const southeastAsia = w('BRN KHM IDN LAO MYS MMR PHL SGP THA TLS VNM');
const southAsia = w('AFG BGD BTN IND MDV NPL PAK LKA');
const centralAsia = w('KAZ KGZ TJK TKM UZB AFG');
const caucasus = w('GEO ARM AZE');
const northAfrica = w('DZA EGY LBY MAR TUN SDN ESH');
const westAfrica = w('BEN BFA CPV CIV GMB GHA GIN GNB LBR MLI MRT NER NGA SEN SLE TGO SHN');
const centralAfrica = w('AGO CMR CAF TCD COG COD GNQ GAB STP');
const eastAfrica = w('BDI COM DJI ERI ETH KEN MDG MWI MUS MOZ RWA SYC SOM SSD TZA UGA REU MYT');
const southernAfrica = w('BWA SWZ LSO NAM ZAF ZMB ZWE MOZ MWI AGO MDG');
const centralAmerica = w('BLZ CRI SLV GTM HND NIC PAN');
const caribbean = w('ATG BHS BRB CUB DMA DOM GRD HTI JAM KNA LCA VCT TTO AIA ABW VGB CYM CUW GLP MTQ MSR PRI BLM MAF SXM TCA VIR BES');
const pacific = w('PNG FJI SLB VUT WSM TON KIR FSM MHL PLW NRU TUV ASM COK GUM MNP NCL NIU PCN PYF TKL WLF NFK');
const europe = w(`ALB AND AUT BLR BEL BIH BGR HRV CYP CZE DNK EST FIN FRA DEU GRC HUN ISL IRL ITA XKX LVA LIE LTU LUX MLT MDA MCO MNE NLD MKD NOR POL PRT ROU RUS SMR SRB SVK SVN ESP SWE CHE UKR GBR VAT
  TUR FRO GIB GGY IMN JEY ALA SJM`).concat(caucasus);
const uniq = (...a: string[][]) => [...new Set(a.flat())];

export const REGION_MEMBERS: Record<string, string[]> = {
  europe,
  'north-america': uniq(w('CAN USA MEX GRL BMU SPM'), centralAmerica, caribbean),
  'central-america': centralAmerica,
  caribbean,
  'south-america': w('ARG BOL BRA CHL COL ECU GUY PRY PER SUR URY VEN GUF FLK SGS'),
  asia: uniq(middleEast.filter((x) => x !== 'EGY'), eastAsia, southeastAsia, southAsia, centralAsia, caucasus, ['RUS']),
  'east-asia': eastAsia, 'southeast-asia': southeastAsia, 'south-asia': southAsia, 'central-asia': centralAsia, 'middle-east': middleEast,
  africa: uniq(northAfrica, westAfrica, centralAfrica, eastAfrica, southernAfrica),
  'north-africa': northAfrica, 'west-africa': westAfrica, 'central-africa': centralAfrica, 'east-africa': eastAfrica, 'southern-africa': southernAfrica,
  oceania: uniq(w('AUS NZL CCK CXR'), pacific),
  'pacific-islands': pacific,
};

const area = (id: string, name: string, lng: number, lat: number, zoom: number): Region => ({ id, name, kind: 'area', unit: 'country', unitPlural: 'countries', center: [lng, lat], zoom });
const country = (a3: string, name: string, unit: string, unitPlural: string, lng: number, lat: number, zoom: number): Region => ({ id: a3, name, kind: 'country', country: a3, unit, unitPlural, center: [lng, lat], zoom });

export const REGIONS: Region[] = [
  { id: 'world', name: 'World', kind: 'world', unit: 'country', unitPlural: 'countries', center: [12, 25], zoom: 1.6 },
  area('europe', 'Europe', 14, 52, 3), area('north-america', 'North America', -95, 42, 2.2), area('central-america', 'Central America', -84.5, 13, 4.6),
  area('caribbean', 'Caribbean', -71, 18, 4.4), area('south-america', 'South America', -60, -20, 2.5), area('asia', 'Asia', 88, 38, 2.1),
  area('east-asia', 'East Asia', 113, 36, 3), area('southeast-asia', 'Southeast Asia', 115, 6, 3.3), area('south-asia', 'South Asia', 78, 22, 3.6),
  area('central-asia', 'Central Asia', 67, 43, 3.5), area('middle-east', 'Middle East', 45, 29, 3.5), area('africa', 'Africa', 18, 2, 2.4),
  area('north-africa', 'North Africa', 13, 26, 3.4), area('west-africa', 'West Africa', -4, 13.5, 3.7), area('central-africa', 'Central Africa', 18, 2, 3.4),
  area('east-africa', 'East Africa', 38, -2, 3.2), area('southern-africa', 'Southern Africa', 28, -20, 3.4), area('oceania', 'Oceania & Pacific', 155, -18, 2.3),
  area('pacific-islands', 'Pacific Islands', 178, -8, 2.7),
  country('DEU', 'Germany', 'Bundesland', 'Bundesländer', 10.4, 51.2, 5), country('USA', 'United States', 'state', 'states', -98, 39.5, 3.4),
  country('FRA', 'France', 'region', 'regions', 2.5, 46.6, 4.8), country('ESP', 'Spain', 'autonomous community', 'autonomous communities', -3.7, 39.8, 4.8),
  country('CAN', 'Canada', 'province or territory', 'provinces and territories', -96, 61, 2.7), country('MEX', 'Mexico', 'state', 'states', -102, 23.7, 4.2),
  country('GBR', 'United Kingdom', 'nation or region', 'nations and regions', -3, 54.8, 4.7), country('ITA', 'Italy', 'region', 'regions', 12.5, 42.2, 4.8),
  country('BRA', 'Brazil', 'state', 'states', -53, -14.5, 3.3), country('ARG', 'Argentina', 'province', 'provinces', -64, -39, 3.3),
  country('AUS', 'Australia', 'state or territory', 'states and territories', 134, -27, 3.3), country('IND', 'India', 'state or territory', 'states and territories', 81, 22.5, 3.8),
  country('CHN', 'China', 'province', 'provinces', 104, 36, 3.1), country('JPN', 'Japan', 'prefecture', 'prefectures', 137.5, 37.5, 4.2),
  country('CHE', 'Switzerland', 'canton', 'cantons', 8.2, 46.8, 6.6), country('AUT', 'Austria', 'Bundesland', 'Bundesländer', 13.4, 47.6, 5.9),
  country('NLD', 'Netherlands', 'province', 'provinces', 5.4, 52.2, 6.2), country('POL', 'Poland', 'voivodeship', 'voivodeships', 19.3, 52.1, 5.2),
  country('TUR', 'Turkey', 'province', 'provinces', 35.3, 39, 4.8), country('RUS', 'Russia', 'federal subject', 'federal subjects', 95, 63, 2.3),
  country('ZAF', 'South Africa', 'province', 'provinces', 24.8, -28.8, 4.6), country('IDN', 'Indonesia', 'province', 'provinces', 118, -2.5, 3.7),
  country('COL', 'Colombia', 'department', 'departments', -73.2, 4.2, 4.6), country('SWE', 'Sweden', 'county', 'counties', 16.5, 62.6, 3.9),
  country('NOR', 'Norway', 'county', 'counties', 15, 65, 3.8), country('KOR', 'South Korea', 'province or metropolitan city', 'provinces and metropolitan cities', 127.8, 36, 6),
];
export const SUB_COUNTRIES = REGIONS.filter((r) => r.kind === 'country').map((r) => r.country!);

// ───────── Stats ─────────
const WB = 'World Bank';
export const STAT_DEFS: StatDef[] = [
  { id: 'population', label: 'Population', unit: 'people', decimals: 0, source: 'World Bank; Wikidata' },
  { id: 'area', label: 'Area', unit: 'km²', decimals: 0, source: 'mledoze/countries' },
  { id: 'density', label: 'Population density', unit: 'people/km²', decimals: 1, source: 'Calculated from population and area' },
  { id: 'gdp', label: 'GDP', unit: 'US$', decimals: 0, source: WB },
  { id: 'gdpPerCapita', label: 'GDP per person', unit: 'US$', decimals: 0, source: WB },
  { id: 'lifeExpectancy', label: 'Life expectancy', unit: 'years', decimals: 1, source: WB },
  { id: 'birthRate', label: 'Birth rate', unit: 'births per 1,000 people', decimals: 1, source: WB },
  { id: 'urban', label: 'Urban population', unit: '%', decimals: 1, source: WB },
  { id: 'internet', label: 'Internet users', unit: '%', decimals: 1, source: WB },
  { id: 'forest', label: 'Forest area', unit: '%', decimals: 1, source: WB },
  { id: 'co2PerCapita', label: 'CO₂ emissions per person', unit: 't', decimals: 2, source: WB },
];
export const WB_INDICATORS: Partial<Record<StatId, string>> = {
  population: 'SP.POP.TOTL', gdp: 'NY.GDP.MKTP.CD', gdpPerCapita: 'NY.GDP.PCAP.CD', lifeExpectancy: 'SP.DYN.LE00.IN', birthRate: 'SP.DYN.CBRT.IN',
  urban: 'SP.URB.TOTL.IN.ZS', internet: 'IT.NET.USER.ZS', forest: 'AG.LND.FRST.ZS', co2PerCapita: 'EN.GHG.CO2.PC.CE.AR5',
};
