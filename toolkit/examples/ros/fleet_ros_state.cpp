#include <chrono>
#include <cstdio>
#include <cstring>
#include <memory>

#include "rclcpp/rclcpp.hpp"
#include "std_msgs/msg/string.hpp"

int main(int argc, char **argv)
{
    if (argc < 2 || (std::strcmp(argv[1], "pub") != 0 && std::strcmp(argv[1], "sub") != 0)) {
        std::fprintf(stderr, "Usage: fleet-ros-state pub|sub\n");
        return 2;
    }

    const bool publish = std::strcmp(argv[1], "pub") == 0;
    rclcpp::init(0, nullptr);
    auto node = std::make_shared<rclcpp::Node>(publish ? "fleet_state_publisher" : "fleet_state_subscriber");
    auto deadline = node->create_wall_timer(std::chrono::seconds(15), [] { rclcpp::shutdown(); });
    bool received = false;
    rclcpp::Publisher<std_msgs::msg::String>::SharedPtr publisher;
    rclcpp::Subscription<std_msgs::msg::String>::SharedPtr subscription;
    rclcpp::TimerBase::SharedPtr timer;
    if (publish) {
        publisher = node->create_publisher<std_msgs::msg::String>("/fleet/toolkit/state", 10);
        timer = node->create_wall_timer(std::chrono::milliseconds(250), [publisher] {
            std_msgs::msg::String state;
            state.data = "{\"robot\":0,\"x_mm\":1250,\"y_mm\":-750,\"battery\":80}";
            publisher->publish(state);
        });
    } else {
        subscription = node->create_subscription<std_msgs::msg::String>(
            "/fleet/toolkit/state", 10, [&received](const std_msgs::msg::String &state) {
                received = true;
                std::puts(state.data.c_str());
                rclcpp::shutdown();
            });
    }
    rclcpp::spin(node);
    if (rclcpp::ok())
        rclcpp::shutdown();
    return publish || received ? 0 : 1;
}
