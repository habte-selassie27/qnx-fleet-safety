#include <stdio.h>

int main(void)
{
    return puts("{\"robot\":0,\"x_mm\":1250,\"y_mm\":-750,\"battery\":80}") == EOF;
}
