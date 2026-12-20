package com.gpower.pos.data.model

import com.gpower.pos.data.mongo.DirectMongoRepository
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CatalogRestrictionsTest {

    @Test
    fun sanitize_deduplicatesAndFiltersInvalidSaleTypes() {
        val raw = CatalogRestrictions(
            hiddenSaleTypes = listOf("Cartons", "InvalidType", "Cartons"),
            hiddenCategories = listOf("  Fish  ", "fish", "Frozen   Turkey", ""),
            hiddenStockIds = listOf("  abc123 ", "abc123", ""),
            hiddenProductIds = listOf("prod1", "prod1"),
        )
        val clean = raw.sanitized()
        assertEquals(listOf("Cartons"), clean.hiddenSaleTypes)
        assertEquals(listOf("Fish", "Frozen Turkey"), clean.hiddenCategories)
        assertEquals(listOf("abc123"), clean.hiddenStockIds)
        assertEquals(listOf("prod1"), clean.hiddenProductIds)
        assertEquals(5, clean.totalRuleCount)
    }

    @Test
    fun union_combinesUserAndDeviceRestrictions() {
        val userRules = CatalogRestrictions(
            hiddenCategories = listOf("Fish"),
            hiddenStockIds = listOf("s1"),
        )
        val deviceRules = CatalogRestrictions(
            hiddenSaleTypes = listOf("Kilos"),
            hiddenCategories = listOf("fish", "Turkey"),
            hiddenProductIds = listOf("p1"),
        )
        val merged = userRules.union(deviceRules)
        assertEquals(listOf("Kilos"), merged.hiddenSaleTypes)
        assertEquals(listOf("Fish", "Turkey"), merged.hiddenCategories)
        assertEquals(listOf("s1"), merged.hiddenStockIds)
        assertEquals(listOf("p1"), merged.hiddenProductIds)
    }

    @Test
    fun isHidden_checksTypeCategoryAndExactCollectionId() {
        val rules = CatalogRestrictions(
            hiddenSaleTypes = listOf("Kilos"),
            hiddenCategories = listOf("Frozen Fish"),
            hiddenStockIds = listOf("sharedId1"),
            hiddenProductIds = listOf("prodOnly1"),
        ).sanitized()

        val hiddenByType = CatalogItem(id = "k1", type = "Kilos", name = "Titus", category = "Seafood", price = 5000.0)
        val hiddenByCat = CatalogItem(id = "s2", type = "Cartons", name = "Mackerel", category = "  frozen   fish ", price = 25000.0)
        val hiddenById = CatalogItem(id = "sharedId1", type = "Cartons", name = "Chicken", category = "Poultry", price = 30000.0)
        val visible = CatalogItem(id = "s99", type = "Cartons", name = "Turkey", category = "Poultry", price = 32000.0)

        assertTrue(rules.isHidden(hiddenByType))
        assertTrue(rules.isHidden(hiddenByCat))
        assertTrue(rules.isHidden(hiddenById))
        assertFalse(rules.isHidden(visible))
        // Stock ID should not hide a Kilos item if Kilos weren't hidden
        val idOnlyRules = CatalogRestrictions(hiddenStockIds = listOf("sameId")).sanitized()
        assertFalse(idOnlyRules.isHidden("Kilos", "sameId", ""))
        assertTrue(idOnlyRules.isHidden("Cartons", "sameId", ""))
    }

    @Test
    fun jsonAndBsonRoundTrip_preservesRules() {
        val original = CatalogRestrictions(
            hiddenSaleTypes = listOf("Cartons"),
            hiddenCategories = listOf("Fish", "Turkey"),
            hiddenStockIds = listOf("507f1f77bcf86cd799439011"),
            hiddenProductIds = listOf("507f1f77bcf86cd799439012"),
        ).sanitized()

        val fromJson = CatalogRestrictions.fromJsonString(original.toJsonObject().toString())
        assertEquals(original, fromJson)

        val bson = DirectMongoRepository.toBsonCatalogRestrictions(original)
        val fromBson = DirectMongoRepository.parseBsonCatalogRestrictions(bson)
        assertEquals(original, fromBson)
    }
}
