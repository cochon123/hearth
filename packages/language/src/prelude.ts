/**
 * What a script finds in front of it: `house`, `measure` and `log`. This text runs inside the sandbox, before the
 * script. It is plain JavaScript over plain data; nothing in it can reach outside.
 *
 * It is documented to the AI in `SCRIPT_GUIDE`, which says only what the script can do, in a few lines.
 */

export const SCRIPT_GUIDE = [
  "A script is the body of a function; it can `return` its answer. It sees `house`, `measure` and `log(...)`.",
  "house.levels: the storeys {handle, name, elevationMm, heightMm, order}. house.pieces: every piece {handle, kind, levelId, ...its fields}. Pieces that point at another piece hold its name (wallId: \"ground_wall_7410\").",
  "house.get(name); house.find(\"window\") or house.find(\"room\", r => r.roomType === \"bedroom\") or house.find({kind: \"wall\", levelId: \"ground\"}); house.levelOf(piece).",
  "house.roomsOf(piece) gives the rooms next to a wall, door or window. house.heightAboveGroundMm(piece) gives a window's sill (or a piece's elevation) above the ground.",
  "house.problems() lists what the house still owes (each with id, place, measured, required).",
  "To change the house (house_change only): edit fields directly (w.widthMm = 1200), house.add({kind, handle, levelId, ...fields}), house.remove(pieceOrName), house.addLevel({...}). New pieces keep the name you give them.",
  "measure: lengthMm(a, b), areaMm2(polygon), centroid(polygon), inside(point, polygon), distanceToSegmentMm(p, a, b), bounds(points).",
].join("\n");

export const PRELUDE = String.raw`
"use strict";
(function () {
  var parse = JSON.parse, stringify = JSON.stringify, hasOwn = Object.prototype.hasOwnProperty;
  var input = parse(__inputText);
  var doc = input.doc;
  var problemsList = input.problems === undefined ? null : input.problems;
  var before = stringify(doc);

  var measure = {
    lengthMm: function (a, b) { return Math.hypot(b.x - a.x, b.y - a.y); },
    areaMm2: function (poly) {
      var sum = 0;
      for (var i = 0; i < poly.length; i++) { var p = poly[i], q = poly[(i + 1) % poly.length]; sum += p.x * q.y - q.x * p.y; }
      return Math.abs(sum) / 2;
    },
    centroid: function (poly) {
      var x = 0, y = 0;
      for (var i = 0; i < poly.length; i++) { x += poly[i].x; y += poly[i].y; }
      return { x: x / poly.length, y: y / poly.length };
    },
    inside: function (pt, poly) {
      var inside = false;
      for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        var a = poly[i], b = poly[j];
        if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
      }
      return inside;
    },
    distanceToSegmentMm: function (p, a, b) {
      var dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
      var t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
      return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    },
    bounds: function (points) {
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (var i = 0; i < points.length; i++) {
        if (points[i].x < minX) minX = points[i].x; if (points[i].y < minY) minY = points[i].y;
        if (points[i].x > maxX) maxX = points[i].x; if (points[i].y > maxY) maxY = points[i].y;
      }
      return { minX: minX, minY: minY, maxX: maxX, maxY: maxY, widthMm: maxX - minX, depthMm: maxY - minY };
    }
  };

  function nameOf(x) { return x && typeof x === "object" ? x.handle : x; }
  function lookup(name) {
    var i;
    for (i = 0; i < doc.pieces.length; i++) if (doc.pieces[i].handle === name) return doc.pieces[i];
    for (i = 0; i < doc.levels.length; i++) if (doc.levels[i].handle === name) return doc.levels[i];
    for (i = 0; i < doc.pieces.length; i++) if (doc.pieces[i].id === name) return doc.pieces[i];
    for (i = 0; i < doc.levels.length; i++) if (doc.levels[i].id === name) return doc.levels[i];
    return undefined;
  }
  function kindMatches(piece, kind) {
    return piece.kind === kind || piece.kind.split(".").pop() === kind || piece.kind.split(".")[0] === kind;
  }
  function wallRooms(wall) {
    if (!wall || !wall.a || !wall.b) return [];
    var reach = Math.max(wall.thicknessMm || 0, 100) + 150, found = [];
    var samples = [0.2, 0.5, 0.8].map(function (t) { return { x: wall.a.x + (wall.b.x - wall.a.x) * t, y: wall.a.y + (wall.b.y - wall.a.y) * t }; });
    for (var i = 0; i < doc.pieces.length; i++) {
      var room = doc.pieces[i];
      if (room.kind !== "room" || room.levelId !== wall.levelId || !room.polygon) continue;
      var touches = false;
      for (var k = 0; k < room.polygon.length && !touches; k++) {
        var p = room.polygon[k], q = room.polygon[(k + 1) % room.polygon.length];
        for (var s = 0; s < samples.length; s++) if (measure.distanceToSegmentMm(samples[s], p, q) <= reach) { touches = true; break; }
      }
      if (touches) found.push(room);
    }
    return found;
  }

  var house = {
    levels: doc.levels,
    pieces: doc.pieces,
    info: doc.house,
    settings: doc.settings,
    get: function (name) { return lookup(nameOf(name)); },
    find: function (what, where) {
      var list = doc.pieces, test = null;
      if (typeof what === "function") test = what;
      else if (typeof what === "string") test = function (p) { return kindMatches(p, what); };
      else if (what && typeof what === "object") {
        test = function (p) {
          for (var key in what) if (hasOwn.call(what, key)) {
            if (key === "kind" ? !kindMatches(p, what.kind) : p[key] !== what[key]) return false;
          }
          return true;
        };
      }
      var out = [];
      for (var i = 0; i < list.length; i++) if ((!test || test(list[i])) && (typeof where !== "function" || where(list[i]))) out.push(list[i]);
      return out;
    },
    levelOf: function (piece) { var l = lookup(piece && piece.levelId); return l && doc.levels.indexOf(l) >= 0 ? l : undefined; },
    roomsOf: function (piece) {
      if (!piece) return [];
      if (piece.kind === "wall") return wallRooms(piece);
      return wallRooms(lookup(piece.wallId || piece.hostId));
    },
    heightAboveGroundMm: function (piece) {
      var level = house.levelOf(piece);
      var base = level ? level.elevationMm || 0 : 0;
      return base + (typeof piece.sillHeightMm === "number" ? piece.sillHeightMm : typeof piece.elevationMm === "number" ? piece.elevationMm : 0);
    },
    problems: function () {
      if (problemsList === null) throw new Error("house.problems() is not available here");
      return problemsList;
    },
    add: function (piece) {
      if (!piece || typeof piece.kind !== "string") throw new Error("house.add needs a kind, e.g. house.add({kind: \"window\", ...})");
      if (piece.handle === undefined) {
        var n = 1;
        while (lookup(piece.kind.replace(/[^a-z0-9]+/gi, "_").toLowerCase() + "_" + n)) n++;
        piece.handle = piece.kind.replace(/[^a-z0-9]+/gi, "_").toLowerCase() + "_" + n;
      }
      if (lookup(piece.handle)) throw new Error("The name " + piece.handle + " is already used");
      doc.pieces.push(piece);
      return piece;
    },
    addLevel: function (level) {
      if (!level || typeof level.handle !== "string") throw new Error("house.addLevel needs a handle, e.g. house.addLevel({handle: \"first\", name: \"First\", elevationMm: 2700, heightMm: 2700, order: 1})");
      if (lookup(level.handle)) throw new Error("The name " + level.handle + " is already used");
      doc.levels.push(level);
      return level;
    },
    remove: function (what) {
      var name = nameOf(what);
      var gone = {};
      gone[name] = true;
      var grew = true;
      while (grew) {
        grew = false;
        for (var i = 0; i < doc.pieces.length; i++) {
          var p = doc.pieces[i];
          if (gone[p.handle]) continue;
          if ((p.hostId && gone[p.hostId]) || (p.wallId && gone[p.wallId])) { gone[p.handle] = true; grew = true; }
        }
      }
      var kept = doc.pieces.filter(function (p) { return !gone[p.handle]; });
      var removed = doc.pieces.length - kept.length;
      doc.pieces.length = 0;
      for (var j = 0; j < kept.length; j++) doc.pieces.push(kept[j]);
      var lvl = doc.levels.filter(function (l) { return l.handle !== name; });
      if (lvl.length !== doc.levels.length) {
        doc.levels.length = 0;
        for (var m = 0; m < lvl.length; m++) doc.levels.push(lvl[m]);
        removed++;
      }
      if (removed === 0) throw new Error("There is nothing called " + name + " to remove");
      return removed;
    }
  };

  function show(value) {
    if (typeof value === "string") return value;
    try { var text = stringify(value); return text === undefined ? String(value) : text; } catch (e) { return String(value); }
  }

  globalThis.__run = function () {
    var logs = [], result = null, error = null;
    try {
      var value = __userFunction(house, function () { logs.push(Array.prototype.map.call(arguments, show).join(" ")); }, measure);
      var text = stringify(value);
      result = text === undefined ? null : parse(text);
    } catch (e) {
      error = { name: String(e && e.name), message: String(e && e.message), stack: String(e && e.stack) };
    }
    var after = stringify(doc);
    globalThis.__output = stringify({ result: result, logs: logs, error: error, changed: after !== before, doc: after !== before ? doc : null });
  };
})();
`;
