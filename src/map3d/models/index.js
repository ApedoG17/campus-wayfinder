// Buildings made by hand (D39, D40). Each: { id, at: { lat, lng }, height, keepClear: [rect], build(THREE) },
// and optionally trees: [x, z, crown radius, height] and also: [{ lat, lng }], other footprints it covers.
import { balme } from './balme.js';
import { greatHall } from './great-hall.js';
import { commonwealth, akuafoAnnexes } from './halls.js';
import { africanStudies, economics, arts, earthScience, geography, climate, mainEntrance, police, jqb } from './departments.js';

export const MODELS = [balme, greatHall, commonwealth, ...akuafoAnnexes, africanStudies, economics, arts, earthScience, geography, climate, mainEntrance, police, jqb];
