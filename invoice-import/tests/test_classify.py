import unittest

from classify import (
    PackInfo, classify, clean_name, eggs_per_pack, format_pack_size, is_egg, is_unattributed_discount, normalise_name,
    pack_word, parse_pack, parse_pack_text, pieces_of, Pieces, product_key,
)


class PackParsingTest(unittest.TestCase):
    def check(self, description, size, unit, count=None):
        self.assertEqual(parse_pack(description), PackInfo(size, unit, count), description)

    def test_unit_first_size_times_count(self):
        self.check("ML10X102 OLIO EVO MONODOSE", 10, "ml", 102)
        self.check("GR25X40 ZUCCHERO BUSTINE", 25, "g", 40)
        self.check("KG1X10 FARINA", 1, "kg", 10)
        self.check("CL 5 X 24 SCIROPPO", 50, "ml", 24)
        self.check("LT 1,5 x 6 ACETO", 1.5, "l", 6)

    def test_a_fraction_of_a_unit_is_not_its_denominator(self):
        self.check("BRESAOLA STELLA 1/2KG", 0.5, "kg")
        self.check("SALAME 1/4 KG", 0.25, "kg")
        self.check("FARINA KG 25", 25, "kg")

    def test_a_carton_weight_is_not_multiplied_by_its_piece_count(self):
        # Mirrored word for word in tests/invoice-zip-classify.test.mjs.
        self.check("BRIOCHE mignon 35/40gr 2Kg* 55pz", 2, "kg")
        self.check("ESEMPIO 85gr 5Kg* 60pz", 5, "kg")
        self.check("ESEMPIO 35/40gr 2Kg* 6pz", 2, "kg", 6)
        self.check("PATATE 2,5kg* 4pz", 2.5, "kg", 4)
        self.check("PASTA 85gr* 50pz", 85, "g", 50)

    def test_the_count_first_then_grams_each(self):
        # Mirrored word for word in tests/invoice-zip-classify.test.mjs.
        self.check("9014 Vergn zucchero bianco bustina 2000x4g", 4, "g", 2000)
        self.check("9164 Vergn zucchero grezzo bustina 1000x4g", 4, "g", 1000)
        self.check("542 Vergn caps FAP ginseng dolce 50x6,5g", 6.5, "g", 50)
        self.check("SO-FOR P.FIL SOL 5X 1KG", 1, "kg", None)
        self.check("ZUCCHERO BUSTINA 1x4g", 4, "g", None)

    def test_pieces_a_count_written_as_pieces_next_to_grams_of_one_piece(self):
        # Mirrored word for word in tests/invoice-zip-classify.test.mjs.
        self.assertEqual(pieces_of("SG.CR.1980 PF VUOTO 85gr* 50pz"), Pieces(50, 85))
        self.assertEqual(pieces_of("CORNETTO RE BORBONE PZ.50 GR.85"), Pieces(50, 85))
        self.assertEqual(pieces_of("CORNETTO RE BORBONE CEREALI GR.85X50P"), Pieces(50, 85))
        self.assertEqual(pieces_of("PA Arancini BUFFET Ragu' 50gr* 150pz"), Pieces(150, 50))
        self.assertEqual(pieces_of("MI GRAFFA mignon 35/40gr 2Kg* 55pz"), Pieces(55, 36.4))
        self.assertEqual(pieces_of("BRIOCHE mignon 35/40gr 2k* 55pz"), Pieces(55, 36.4))
        self.assertEqual(pieces_of("ESEMPIO 85gr 5Kg* 60pz"), Pieces(60, 83.3))
        for text in ("DR CIPOLLE FETTE 2,5kg* 4pz", "PATATE DIPPING STREEPS LW KG.2.5X4", "SANTA LUCIA TRIS G 100X3 FLASH",
                     "TONNO gr.60X6 OO MARE APERTO", "9014 Vergn zucchero bianco bustina 2000x4g",
                     "99715 PULY CAF PLUS POLVERE G 570 (X12PZ)", "ESEMPIO 35/40gr 2Kg* 6pz", "BRIOCHE 37,5gr 2Kg* 55pz",
                     "CORNETTI SFUSI 10 PZ", "UOVA FRESCHE DA 30 PZ", "PASTA 85gr* 1pz", ""):
            self.assertIsNone(pieces_of(text), text)

    def test_a_bare_k_before_the_star_is_a_kilo_nowhere_else(self):
        # Mirrored word for word in tests/invoice-zip-classify.test.mjs.
        self.check("PATATE FETTE 4X2,5k*    4pz", 2.5, "kg", 4)
        self.check("PANZEROTTI MIGNON2.5k*    1pz", 2.5, "kg", 1)
        self.check("BRIOCHE mignon 35/40gr 2k* 55pz", 2, "kg")
        self.check("SALAME 1/2k* 4pz", 0.5, "kg", 4)
        self.check("ART123K*5 FARINA KG 25", 25, "kg")
        self.check("PANINI 30GR 2KG*50PZ", 2, "kg", 50)
        self.assertIsNone(parse_pack("SERIE 5KX2"))
        self.assertIsNone(parse_pack("T65K*10 FARINA"))

    def test_unit_first_does_not_match_inside_a_word(self):
        self.assertIsNone(parse_pack("BUSTE ML"))
        self.assertIsNone(parse_pack("DOLCE5X3"))

    def test_the_prototype_patterns(self):
        self.check("PASTA 2,5kg* 4pz", 2.5, "kg", 4)
        self.check("PASTA 85gr* 50pz", 85, "g", 50)
        self.check("PASTA PZ.50 GR.85", 85, "g", 50)
        self.check("BISCOTTI gr.70x6", 70, "g", 6)
        self.check("ZUCCHERO KG 25", 25, "kg")
        self.check("SEMOLA 2,5KG", 2.5, "kg")
        self.check("LIEVITO GR.250", 250, "g")
        self.check("SALE G.1000", 1000, "g")
        self.check("SALE GR 250", 250, "g")
        self.check("MANDORLE 500 g", 500, "g")
        self.check("OLIO LT 1", 1, "l")
        self.check("ACETO 1L", 1, "l")
        self.check("SCIROPPO ML 500", 500, "ml")

    def test_the_new_patterns(self):
        self.check("PASSATA kg 2,5 x 4", 2.5, "kg", 4)
        self.check("PASSATA KG.2,5X4", 2.5, "kg", 4)
        self.check("CAFFE GRANI 1kgx6", 1, "kg", 6)
        self.check("CAPSULE 7gx80", 7, "g", 80)
        self.check("POLVERE G 570 (X12PZ)", 570, "g", 12)
        self.assertIsNone(parse_pack("VITAMINA G 5"))

    def test_no_size_in_the_description(self):
        self.assertIsNone(parse_pack("BUSTE CARTA"))
        self.assertIsNone(parse_pack(""))

    def test_formatting_is_dot_decimal_and_has_no_trailing_zeros(self):
        self.assertEqual(format_pack_size(2.5, "kg"), "2.5 kg")
        self.assertEqual(format_pack_size(25.0, "kg"), "25 kg")
        self.assertEqual(format_pack_size(250, "g"), "250 g")

    def test_typed_weights(self):
        self.assertEqual(parse_pack_text("2,5 kg"), (2.5, "kg"))
        self.assertEqual(parse_pack_text("250g"), (250.0, "g"))
        self.assertEqual(parse_pack_text("1 l"), (1.0, "l"))
        self.assertEqual(parse_pack_text("500 ML"), (500.0, "ml"))
        self.assertIsNone(parse_pack_text("un sacco"))
        self.assertIsNone(parse_pack_text("0 kg"))
        self.assertIsNone(parse_pack_text(""))


class EggTest(unittest.TestCase):
    def test_count_in_the_description(self):
        self.assertTrue(is_egg("UOVA FRESCHE DA 30 UOVA"))
        self.assertEqual(eggs_per_pack("UOVA FRESCHE DA 30 UOVA"), 30)
        self.assertEqual(eggs_per_pack("30 UOVA CAT. M"), 30)
        self.assertEqual(eggs_per_pack("UOVA CAT. M X30"), 30)
        self.assertIsNone(eggs_per_pack("UOVA CAT. M"))
        self.assertFalse(is_egg("PASTA FRESCA"))


class ClassifyTest(unittest.TestCase):
    def kind(self, description, qty=1.0, total=5.0):
        return classify(description, qty, total)

    def test_sugar_in_sacks_is_an_ingredient_not_packaging(self):
        self.assertEqual(self.kind("ZUCCHERO SACCHI DA KG 25"), ("ingrediente", ""))

    def test_sfarinato_is_a_flour_a_real_sack_line_is_still_packaging(self):
        self.assertEqual(self.kind("SFARINATO BIO INTEGRALE PERCIASACCHI")[0], "ingrediente")
        self.assertEqual(self.kind("Sfarinato tipo 1 bio")[0], "ingrediente")
        self.assertEqual(self.kind("SACCHI N.U. AMBRATI")[0], "packaging")

    def test_millerighe_vaschette_vaso_cottura_alluminio_and_coprivassoi_are_packaging(self):
        # 28 Nov 2026, real import. A jar of honey is still an ingredient.
        for text in ("MILLERIGHE + FINESTRA PVC SICILIA 25X16X5", "VASCH.CUORE NERO I DESS", "VASO COTTURA",
                     "ALLUMINIO ROT.RICAMBIO OTT", "500 COPRIVASSOI 21X31"):
            self.assertEqual(self.kind(text)[0], "packaging", text)
        self.assertEqual(self.kind("MIELE VASO 500G")[0], "ingrediente")

    def test_fruit_and_ice_cream_in_a_tray_are_ingredients(self):
        # 28 Nov 2026: food in a tray is food.
        for text in ("FRAGOLE VASCH. 250G", "LAMPONI VASCHETTA GR 125", "GELATO VASCHETTA 3KG", "MIRTILLI VASCHETTA 125G"):
            self.assertEqual(self.kind(text)[0], "ingrediente", text)

    def test_real_packaging_still_is_packaging(self):
        self.assertEqual(self.kind("SACCHETTI CARTA PANE")[0], "packaging")
        self.assertEqual(self.kind("BUSTE PLASTICA")[0], "packaging")
        self.assertEqual(self.kind("CARTA FORNO")[0], "packaging")

    def test_beverages_are_resale_ready_made_food_is_an_ingredient(self):
        self.assertEqual(self.kind("ACQUA NATURALE 50 CL")[0], "rivendita")
        self.assertEqual(self.kind("COCA COLA LATTINA")[0], "rivendita")
        # Real lines of 14 Nov 2026 that were proposed as ingredients, and their kin.
        for text in ("LIMONATA TOM LATTINA CL 33X24", "TONICA SCHWEPPES LEMON CL 18X24", "GASSOSA BOTTIGLIA CL 27X24",
                     "SPUMA BIONDA CL 25X24", "CEDRATA TASSONI CL 18X24", "GINGER BEER CL 20X24"):
            self.assertEqual(self.kind(text)[0], "rivendita", text)
        self.assertEqual(self.kind("CORNETTO ALLA CREMA")[0], "ingrediente")
        self.assertEqual(self.kind("FECOLA DI PATATE")[0], "ingrediente")

    def test_soft_drink_words_are_whole_words(self):
        # Mise 2 (15 Nov 2026): candied ginger is a pastry ingredient, sparkling wine is not «spuma».
        self.assertEqual(self.kind("GINGER CANDITO KG 1")[0], "ingrediente")
        self.assertEqual(self.kind("SPUMANTE BRUT ESEMPIO CL 75")[0], "ingrediente")
        self.assertEqual(self.kind("TONICHETTO ESEMPIO")[0], "ingrediente")
        for text in ("GINGER ALE CL 20X24", "GINGER BEER CL 20X24", "GINGERINO ESEMPIO", "TONICA SCHWEPPES CL 18X24"):
            self.assertEqual(self.kind(text)[0], "rivendita", text)

    def test_ready_made_food_is_an_ingredient_and_a_potato_peeler_is_packaging(self):
        # Mirrored word for word in tests/invoice-zip-classify.test.mjs.
        for text in ("CR.VUOTO 85gr* 50pz", "PATATE FETTE 2,5kg* 4pz", "CIPOLLE FETTE 2,5kg* 4pz",
                     "PANZEROTTO CREMA 170gr* 25pz", "PASTICCIOTTO AMARENA 110g* 30pz", "TRECCIA NOCI 98g* 60pz"):
            self.assertEqual(self.kind(text)[0], "ingrediente", text)
        self.assertEqual(self.kind("4 PELAPATATE ESEMPIO")[0], "packaging")
        self.assertEqual(self.kind("LIQUIDO LAVASTOVIGLIE ESEMPIO")[0], "packaging")
        self.assertEqual(self.kind("MICRONIZZATORE STD LT 1")[0], "packaging")
        for text in ("AVENA MICRONIZZATA KG 25", "PATATE PADELLATE 2,5KG", "PATATE SACCHETTO 2,5KG",
                     "CORNETTO FANTASIA 85GR* 50PZ", "TRECCIA ALLA BIRRA 98G* 60PZ"):
            self.assertEqual(self.kind(text)[0], "ingrediente", text)
        self.assertEqual(clean_name("BRIOCHE mignon 35/40gr 2Kg* 55pz"), "Brioche mignon")
        self.assertEqual(clean_name("BRIOCHE mignon 35/40gr 2k* 55pz"), "Brioche mignon")
        self.assertEqual(clean_name("PATATE FETTE 4X2,5k* 4pz"), "Patate fette")

    def test_bar_shelf_and_non_food_goods_are_not_ingredients(self):
        # Mirrored word for word in tests/invoice-zip-classify.test.mjs.
        for text in ("YOG. GR.125X2 FRAGOLA", "KEFIR GR.150 FRAGOLA", "DOLCIFICANTE PZ.150",
                     "CAPS BAR DECAFF 7GX80", "CAFFE'CIALDEX15 ESEMPIO"):
            self.assertEqual(self.kind(text)[0], "rivendita", text)
        for text in ("ROT. ALLUMINIO KG 1 CM. 33", "SET GREMBIULE PASTICCERIA", "PALETTE BAMBOO 50X200",
                     "500 COPRIVASSOI 18X24", "100 CARTE PIZZO D35", "SHOPPER BIO 35X10X65",
                     "BORSA SPESA 45X37", "ECO BAGS ROSSO SMALL", "CARAFFA GRADUATA 2 LT",
                     "COPPETTA CONICA CM 20", "L2 ANTICALCARE ESEMPIO", "DETERSIVO PAVIMENTI 5 L",
                     "PENNELLO 60MM", "ASCIUGAMANI RIPIEGATI", "PADEL ALLUMINIO 24CM", "GUANTI NITRILE M"):
            self.assertEqual(self.kind(text)[0], "packaging", text)
        # Food words still win, and a word inside another word is not the keyword.
        for text in ("OLIO EVO ML10X102", "ZUCCHERO BUSTINA 4G", "PAN DI SPUGNA KG 1", "PEPERONI CAPSICUM"):
            self.assertEqual(self.kind(text)[0], "ingrediente", text)

    def test_noise_and_costs_are_excluded(self):
        self.assertEqual(classify("LOTTO 12345", None, None), ("excluded", "riga informativa"))
        self.assertEqual(classify("", 1, 5), ("excluded", "riga informativa"))
        self.assertEqual(classify("OFFERTA SPECIALE", 1, 5), ("excluded", "riga informativa"))
        self.assertEqual(classify("DESCRIZIONE QUALSIASI", 0, 0), ("excluded", "riga informativa"))
        self.assertEqual(classify("SPESE DI TRASPORTO", 1, 5), ("excluded", "spese/trasporto"))
        self.assertEqual(classify("INCASSO CONTRASSEGNO", 1, 5), ("excluded", "spese/trasporto"))

    def test_discount_line_without_product(self):
        self.assertTrue(is_unattributed_discount("SCONTO COMMERCIALE", None, -3.0))
        self.assertTrue(is_unattributed_discount("QUALCOSA", None, -3.0))
        self.assertFalse(is_unattributed_discount("FARINA", 5, -3.0))
        self.assertFalse(is_unattributed_discount("FARINA", None, 3.0))

    # Mirrored by hand in shared/src/invoice-zip/classify.spec.ts (13 Dec 2026). Every line is INVENTED. Here the lines that are
    # not food at all come back as «packaging», as they always did; the app calls them «altro».
    def test_bills_that_are_not_goods_are_costs_at_the_start_of_the_line(self):
        for text in ("CONTRIBUTO CONAI CARTA", "COMPONENTE UI9 ESEMPIO", "CANONE MENSILE ESEMPIO", "QUOTA FISSA POTENZA",
                     "ACCISE ENERGIA", "DEPOSITO CAUZIONALE FUSTI", "MANODOPERA INTERVENTO", "DIRITTO DI CHIAMATA", "SERVIZIO IDRICO",
                     "BUONI PASTO ESEMPIO", "RICARICA SIM ESEMPIO"):
            self.assertEqual(classify(text, 1, 1.0), ("excluded", "spese/trasporto"), text)
        self.assertEqual(classify("SHOPPER MEDIA CONTRIBUTO CONAI ASSOLTO", 1, 1.0)[0], "packaging")
        self.assertNotEqual(classify("SERVIZIO PIATTI", 1, 1.0)[0], "excluded")
        self.assertNotEqual(classify("RICARICA SIFONE", 1, 1.0)[0], "excluded")

    def test_packaging_words_win_over_a_food_word(self):
        for text in ("PORTA COLOMBA MIS 20,5X30X15 G.ESEMPIO", "SCATOLA TORTA PANNA 30X30X12", "PIROTTINI CIOCCOLATO", "PIROTT. ESEMPIO BASSO", "CONT.ALLUM.R60G", "LACCETTI ESEMPIO",
                     "NASTRO ESEMPIO", "TOVAGLIOLI ESEMPIO", "CANNUCCE ESEMPIO", "2 VASSOI ORO", "CESTE ESEMPIO", "FORCHETTE ESEMPIO",
                     "PIATTI CARTA ESEMPIO", "500 SCATOLE ESEMPIO"):
            self.assertEqual(classify(text, 1, 1.0)[0], "packaging", text)
        for text in ("TONNO SCATOLA", "LASAGNE VASSOIO", "CESTINI DI FROLLA", "COLOMBA KG 1", "BISCOTTI IN SCATOLA 500G",
                     "PIATTI PRONTI ESEMPIO", "BIRRA NASTRO AZZURRO CL 33X24"):
            self.assertNotEqual(classify(text, 1, 1.0)[0], "packaging", text)
        self.assertEqual(classify("BISCOTTI IN SCATOLA 500G", 1, 1.0)[0], "ingrediente")

    def test_cleaning_goods_before_food_words(self):
        for text in ("GUANTI BLACK NITRO M", "SPUGNE ABRASIVE", "DEODORANTE ESEMPIO", "SHAMPOO ESEMPIO", "DETERGENTE ESEMPIO",
                     "PULY ESEMPIO", "PUL. ESEMPIO", "GRIGLIA ESEMPIO"):
            self.assertEqual(classify(text, 1, 1.0)[0], "packaging", text)
        for text in ("PAN DI SPUGNA KG 1", "CALAMARI PUL. KG 1", "POLLO GRIGLIA", "GEL ESEMPIO"):
            self.assertEqual(classify(text, 1, 1.0)[0], "ingrediente", text)

    def test_more_food_words_and_drinks_that_look_like_food(self):
        self.assertEqual(classify("PASTA DI PERCIASACCHI 500G", 1, 1.0)[0], "ingrediente")
        self.assertEqual(classify("SPALLA COTTA SGRASSATA KG 4", 1, 1.0)[0], "ingrediente")
        self.assertEqual(classify("SGRASSATORE SPRAY ML 750", 1, 1.0)[0], "packaging")
        self.assertEqual(classify("SUCCO MIRTILLO ESEMPIO CL 20X24", 1, 1.0)[0], "rivendita")
        self.assertEqual(classify("COCA-COLA ESEMPIO", 1, 1.0)[0], "rivendita")
        self.assertEqual(classify("FRAGOLE AL SUCCO", 1, 1.0)[0], "ingrediente")

    # Mirrored by hand in shared/src/invoice-zip/classify.spec.ts (13 Dec 2026).
    def test_a_box_size_is_not_a_weight(self):
        self.assertIsNone(parse_pack("PORTA COLOMBA MIS 20,5X30X15 G.ESEMPIO"))
        self.assertIsNone(parse_pack("SCATOLA TORTA PANNA 30X30X12"))
        self.assertIsNone(parse_pack("SCATOLA 33X33X5"))
        self.assertEqual(parse_pack("BURRO 6X4X100G"), PackInfo(100, "g", 4))
        self.assertEqual(parse_pack("ACQUA NATURALE LT 1,5X6"), PackInfo(1.5, "l", 6))
        self.assertEqual(parse_pack("ZUCCHERO BUSTINA 1x4g"), PackInfo(4, "g", None))
        self.assertEqual(parse_pack("SCATOLA 30X30X12 500G"), PackInfo(500, "g", None))

    def test_no_food_word_no_weight_but_a_box_size_is_packaging(self):
        self.assertEqual(classify("PORTA TORTA ESEMPIO 30X30X5", 1, 1.0)[0], "packaging")
        self.assertEqual(classify("BURRO 6X4X100G", 1, 1.0)[0], "ingrediente")

    def test_cl_with_a_dot_is_a_size(self):
        self.assertEqual(parse_pack("BIRRA ESEMPIO CL.75"), PackInfo(750, "ml", None))
        self.assertEqual(parse_pack("BIRRA ESEMPIO CL 33"), PackInfo(330, "ml", None))
        self.assertIsNone(parse_pack("ESEMPIO CL.5"))

    def test_a_box_size_is_taken_out_only_when_no_real_unit_follows_it(self):
        for text in ("BURRO 6X4X100G PANETTI", "BURRO 6X4X100 G", "WURSTEL 4X25X100G CONF.", "TONNO ESEMPIO 3X80X24 GR"):
            self.assertIsNotNone(parse_pack(text), text)
            self.assertEqual(classify(text, 1, 1.0)[0], "ingrediente", text)
        self.assertEqual(parse_pack("TONNO ESEMPIO 3X80X24 GR"), PackInfo(24, "g", 80))
        self.assertIsNone(parse_pack("SCATOLA 30 X 30 X 12 G.ESEMPIO"))
        self.assertEqual(classify("SCATOLA 30 X 30 X 12 G.ESEMPIO", 1, 1.0)[0], "packaging")

    def test_shape_words_give_way_to_a_real_weight_and_a_food_word(self):
        for text in ("SCATOLA CIOCCOLATINI KG 1", "VASSOIO CORNETTI MISTI KG 2", "CESTA FRAGOLE KG 2", "SCATOLETTE ESEMPIO 3X80G",
                     "SPUGNA AL CACAO KG 1", "GRIGLIATE ESEMPIO KG 2", "CIALDE ESEMPIO 2,5X10", "DISCHI PIZZA 30X40X2"):
            self.assertEqual(classify(text, 1, 1.0)[0], "ingrediente", text)
        self.assertEqual(classify("SCATOLA TORTA PANNA 30X30X12", 1, 1.0)[0], "packaging")
        self.assertEqual(classify("BASE ESEMPIO 30X30X5", 1, 1.0)[0], "packaging")
        self.assertEqual(classify("SPUGNA ESEMPIO", 1, 1.0)[0], "packaging")
        self.assertEqual(classify("BIRRA NASTRO AZZURRO ESEMPIO CL 33X24", 1, 1.0)[0], "rivendita")


class KeyAndNameTest(unittest.TestCase):
    def test_normalised_name(self):
        self.assertEqual(normalise_name("*Crème  brûlée {LOTTO 55 SCAD. 01/27}"), "creme brulee")
        self.assertEqual(normalise_name("FARINA T.00 / KG-25"), "farina t 00 kg 25")

    def test_key_prefers_the_article_code(self):
        self.assertEqual(product_key("IT1", "F00-25", "FARINA"), "IT1|code:F00-25")
        self.assertEqual(product_key("IT1", " ", "Farina {x}"), "IT1|name:farina")

    def test_lot_text_does_not_change_the_key(self):
        self.assertEqual(product_key("IT1", "", "BURRO {LOTTO 1}"), product_key("IT1", "", "BURRO {LOTTO 2}"))

    def test_proposed_name(self):
        self.assertEqual(clean_name("ZUCCHERO SACCHI DA KG 25"), "Zucchero")
        self.assertEqual(clean_name("FARINA TIPO 00 SACCO KG 25", "F00-25"), "Farina tipo 00")
        self.assertEqual(clean_name("*PASSATA 2,5kg* 4pz {LOTTO 7}"), "Passata")
        self.assertEqual(clean_name("OLIO EXTRA VERGINE LT 5"), "Olio extra vergine")
        self.assertEqual(clean_name("KG 25"), "Kg 25")

    def test_pack_word(self):
        self.assertEqual(pack_word("ZUCCHERO SACCHI DA KG 25"), "sacco")
        self.assertEqual(pack_word("PASSATA BUSTE"), "busta")
        self.assertEqual(pack_word("OLIO LATTA LT 5"), "latta")
        self.assertEqual(pack_word("LATTE INTERO"), "")
        self.assertEqual(pack_word("FARINA"), "")

    # Mirrored by hand in shared/src/invoice-zip/lot-text.spec.ts (13 Dec 2026).
    def test_lot_and_expiry_text_without_braces_is_not_part_of_a_name(self):
        text = "SALSA ESEMPIO LOTTO A123 SCAD. 01/27"
        self.assertEqual(clean_name(text), "Salsa esempio")
        self.assertEqual(normalise_name(text), "salsa esempio")
        self.assertEqual(normalise_name(text), normalise_name("SALSA ESEMPIO LOTTO B999 SCAD. 05/28"))
        self.assertEqual(normalise_name("FORMAGGIO L.S ESEMPIO 100"), "formaggio l s esempio 100")
        self.assertEqual(normalise_name("LOTTO UNICO"), "lotto unico")


if __name__ == "__main__":
    unittest.main()
