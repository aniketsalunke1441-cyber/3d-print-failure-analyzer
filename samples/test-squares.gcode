; Hand-written test file for 3D Print Failure Analyzer
; Three 20 x 20 mm square layers, 0.2 mm layer height.
; Exercises: comments, G28, G90/G91, M82 absolute extrusion, G92 reset,
; retraction, Z-hop, travel moves, and a G2 arc on the last layer.
G21 ; millimetres
G28 ; home all axes
G90 ; absolute positioning
M82 ; absolute extrusion
G92 E0 ; reset extruder

; ---- Layer 1 (Z = 0.2) ----
G0 Z0.2 F600
G0 X10 Y10 F6000 ; travel to the corner
G1 X30 Y10 E0.8 F1500 ; front edge
G1 X30 Y30 E1.6
G1 X10 Y30 E2.4 ; back edge
G1 X10 Y10 E3.2
G1 E2.4 F2100 ; retract 0.8 mm
G0 Z0.6 ; z-hop (must NOT become a layer)
G0 X15 Y15 F6000 ; travel inside
G0 Z0.2
G1 E3.2 F2100 ; unretract
G1 X25 Y15 E3.6 F1500 ; inner line

; ---- Layer 2 (Z = 0.4) ----
G92 E0 ; reset extruder again
G0 Z0.4 F600
G0 X10 Y10 F6000
G1 X30 Y10 E0.8 F1500
G1 X30 Y30 E1.6
G1 X10 Y30 E2.4
G1 X10 Y10 E3.2

; ---- Layer 3 (Z = 0.6), relative moves ----
G92 E0
G91 ; relative positioning for XYZ and E
G1 Z0.2 F600
G1 X20 E0.8 F1500
G1 Y20 E0.8
G1 X-20 E0.8
G1 Y-20 E0.8
G90 ; back to absolute
M82
G92 E0
G0 X20 Y12 F6000
G2 X20 Y28 I0 J8 E1.0 F1200 ; clockwise half-circle arc, centre (20,20)
M107
M84 ; motors off
