package com.elsewhere;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class AmapItineraryPoiTest {
    private final ObjectMapper json = new ObjectMapper();
    private final ChinaGeography.City xian = new ChinaGeography().exactCities("西安", "陕西").getFirst();

    @Test
    void doesNotSubstituteAPlaceNameSharedByAccommodations() throws Exception {
        var pois = json.readTree("""
                [{"name":"西安回民街家庭民宿","adcode":"610104","location":"108.944,34.262"},
                 {"name":"西安回民街旅居中心","adcode":"610104","location":"108.943,34.261","typecode":"100100"},
                 {"name":"西安回民街共享空间","adcode":"610104","location":"108.945,34.263",
                  "type":"住宿服务;宾馆酒店;宾馆酒店"}]
                """);

        assertThat(AmapItinerary.selectPlace(xian, "西安回民街", pois)).isNull();
    }

    @Test
    void keepsTheStreetAliasAndExplicitLodgingMatches() throws Exception {
        var pois = json.readTree("""
                [{"name":"西安回民街家庭民宿","adcode":"610104","location":"108.944,34.262","typecode":"100100"},
                 {"name":"西安回民街历史文化街区","adcode":"610104","location":"108.946,34.265"}]
                """);

        assertThat(AmapItinerary.selectPlace(xian, "西安回民街", pois).name()).isEqualTo("西安回民街历史文化街区");
        assertThat(AmapItinerary.selectPlace(xian, "西安回民街家庭民宿", pois).name()).isEqualTo("西安回民街家庭民宿");
        assertThat(AmapItinerary.selectPlace(xian, "回民街家庭民宿", pois).name()).isEqualTo("西安回民街家庭民宿");
    }
}
